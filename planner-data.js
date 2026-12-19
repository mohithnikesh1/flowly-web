/* Supabase persistence. Publishable key only; existing row policies enforce ownership. */
(function (root) {
  'use strict';
  const C = root.PlannerCore;
  class PlannerData {
    constructor(client) { this.client = client; this.user = null; this.timezone = null; this.data = {}; }
    async result(request) {
      const { data, error } = await request;
      if (error) throw new Error(error.message || 'The request failed.');
      return data;
    }
    async all(table, configure = q => q) {
      const rows = [], size = 500;
      for (let offset = 0; ; offset += size) {
        let q = this.client.from(table).select('*').eq('user_id', this.user.id).order('id');
        const page = await this.result(configure(q).range(offset, offset + size - 1));
        rows.push(...(page || []));
        if (!page || page.length < size) break;
      }
      return rows;
    }
    async initialize() {
      const { data, error } = await this.client.auth.getSession();
      if (error) throw error;
      if (!data.session) return false;
      this.user = data.session.user;
      const version = await this.client.rpc('gp_phase1_version');
      if (version.error || version.data !== 1) throw new Error('One-time setup needed: run sql/01-phase1-finish.sql in Supabase SQL Editor, then click Retry.');
      let profile = await this.result(this.client.from('profiles').select('id,timezone').eq('id', this.user.id).maybeSingle());
      if (!profile) {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        await this.result(this.client.from('profiles').upsert({ id: this.user.id, timezone }, { onConflict: 'id', ignoreDuplicates: true }));
        profile = await this.result(this.client.from('profiles').select('id,timezone').eq('id', this.user.id).single());
      }
      if (!profile?.timezone) throw new Error('Your saved timezone is missing. Check your profile before continuing.');
      C.today(profile.timezone); // Validate before making scheduling decisions.
      this.timezone = profile.timezone;
      return true;
    }
    async read() {
      const tables = ['goals', 'milestones', 'tasks', 'task_occurrences', 'avoidance_checkins', 'goal_pause_periods'];
      const results = await Promise.all(tables.map(t => this.all(t)));
      this.data = Object.fromEntries(tables.map((t, i) => [t, results[i]]));
      return this.data;
    }
    async chunks(rows, action) { for (let i = 0; i < rows.length; i += 200) await action(rows.slice(i, i + 200)); }
    periods(goalId) { return this.data.goal_pause_periods.filter(p => p.goal_id === goalId); }
    async reconcile(through) {
      const today = C.today(this.timezone);
      const goals = new Map(this.data.goals.map(g => [g.id, g]));
      const existing = new Set(this.data.task_occurrences.map(o => `${o.task_id}:${o.sequence_number}`));
      const inserts = [];
      for (const task of this.data.tasks) {
        const goal = goals.get(task.goal_id);
        if (!goal || task.status !== 'active' || goal.status !== 'active') continue;
        const periods = this.periods(goal.id);
        for (const target of C.recurrence(task, through)) {
          if (existing.has(`${task.id}:${target.sequence_number}`) || C.pausedOn(target.scheduled_date, periods, this.timezone)) continue;
          inserts.push({ ...target, task_id: task.id, user_id: this.user.id, scheduled_time: task.scheduled_time || null, status: target.scheduled_date < today ? 'missed' : 'pending', completed_at: null });
        }
      }
      await this.chunks(inserts, rows => this.result(this.client.from('task_occurrences').upsert(rows, { onConflict: 'task_id,sequence_number', ignoreDuplicates: true })));
      // Conditional updates prevent a concurrent completion/reschedule from being overwritten.
      const tasks = new Map(this.data.tasks.map(t => [t.id, t]));
      for (const occ of this.data.task_occurrences) {
        const task = tasks.get(occ.task_id), goal = task && goals.get(task.goal_id);
        if (!goal || task.status !== 'active' || occ.status !== 'pending' || !C.occurrenceDue(occ, today) || C.pausedOn(occ.scheduled_date, this.periods(goal.id), this.timezone)) continue;
        if (goal.status !== 'active' && !this.periods(goal.id).length) continue;
        await this.result(this.client.from('task_occurrences').update({ status: 'missed', completed_at: null }).eq('id', occ.id).eq('user_id', this.user.id).eq('status', 'pending').eq('scheduled_date', occ.scheduled_date));
      }
      const missingCheckins = [];
      for (const goal of this.data.goals.filter(g => g.goal_type === 'avoidance')) {
        // An old manually deactivated goal without pause history cannot be backfilled safely.
        if (goal.status !== 'active' && !this.periods(goal.id).length) continue;
        const records = this.data.avoidance_checkins.filter(c => c.goal_id === goal.id);
        for (const day of C.avoidanceDays(goal, records, this.periods(goal.id), this.timezone, today)) {
          if (day.status === 'missed' && !day.record) missingCheckins.push({ goal_id: goal.id, user_id: this.user.id, checkin_date: day.checkin_date, status: 'missed', note: null });
        }
      }
      await this.chunks(missingCheckins, rows => this.result(this.client.from('avoidance_checkins').upsert(rows, { onConflict: 'goal_id,checkin_date', ignoreDuplicates: true })));
    }
    async refresh(through) { await this.read(); await this.reconcile(through); return this.read(); }
    async insert(table, payload) { return this.result(this.client.from(table).insert({ ...payload, user_id: this.user.id }).select().single()); }
    async update(table, id, changes, expected) {
      let query = this.client.from(table).update(changes).eq('id', id).eq('user_id', this.user.id);
      if (table !== 'task_occurrences' || !expected) return this.result(query.select().single());
      // Compare in the UPDATE itself. A refresh followed by a write still races another tab.
      query = query.eq('status', expected.status).eq('scheduled_date', expected.scheduled_date);
      query = expected.completed_at == null ? query.is('completed_at', null) : query.eq('completed_at', expected.completed_at);
      if ('scheduled_time' in changes) {
        query = expected.scheduled_time == null ? query.is('scheduled_time', null) : query.eq('scheduled_time', expected.scheduled_time);
      }
      const row = await this.result(query.select().maybeSingle());
      if (!row) throw Object.assign(new Error('This task changed elsewhere. Your change wasn’t applied.'), { code: 'STALE_OCCURRENCE' });
      return row;
    }
    async remove(table, id) {
      const deleted = await this.result(this.client.from(table).delete().eq('id', id).eq('user_id', this.user.id).select('id'));
      if (!deleted?.length) throw new Error('This item no longer exists, or you cannot delete it. Refresh and try again.');
    }
    // Applies a plan from PlannerCore.scheduleChange. Only untouched pending days are removed or retimed.
    // If a split fails part-way, the steps already done are reversed; the next refresh regenerates any old-schedule days.
    async changeSchedule(task, plan) {
      const uid = this.user.id;
      const pendingIn = (query, ids) => query.in('id', ids).eq('user_id', uid).eq('status', 'pending');
      const removeDays = ids => this.chunks(ids, rows => this.result(pendingIn(this.client.from('task_occurrences').delete(), rows)));
      if (plan.kind === 'replace') { await removeDays(plan.removeIds); await this.update('tasks', task.id, plan.taskUpdate); return null; }
      if (plan.kind === 'inplace') {
        await removeDays(plan.removeIds);
        await this.update('tasks', task.id, plan.taskUpdate);
        if (plan.retimeIds.length) await this.chunks(plan.retimeIds, rows => this.result(pendingIn(this.client.from('task_occurrences').update({ scheduled_time: plan.taskUpdate.scheduled_time ?? null }), rows)));
        return null;
      }
      if (plan.kind !== 'split') throw new Error('Unknown schedule change.');
      const created = await this.insert('tasks', plan.newTask);
      try {
        await this.update('tasks', task.id, plan.oldUpdate);
        await removeDays(plan.removeIds);
      } catch (error) {
        await this.update('tasks', task.id, { end_date: task.end_date ?? null }).catch(() => {});
        await this.remove('tasks', created.id).catch(() => {});
        throw new Error(`${error.message} The schedule was not changed.`);
      }
      return created;
    }
    async transition(goalId, status) { await this.result(this.client.rpc('gp_transition_goal', { p_goal_id: goalId, p_status: status })); }
    async checkin(goal, date, status, note) {
      const today = C.today(this.timezone);
      C.parseDate(date);
      if (date > today || date < goal.start_date) throw new Error('Choose a date between the tracking start and today.');
      if (C.pausedOn(date, this.periods(goal.id), this.timezone)) throw new Error('This is a paused date. It is excluded from tracking.');
      if (!['clean', 'difficult_day', 'relapse', 'missed'].includes(status)) throw new Error('Choose a check-in result.');
      if (date === today && status === 'missed') throw new Error('Today is not over yet. Choose a result or leave it unlogged.');
      await this.result(this.client.from('avoidance_checkins').upsert({ goal_id: goal.id, user_id: this.user.id, checkin_date: date, status, note: note.trim() || null }, { onConflict: 'goal_id,checkin_date' }));
    }
  }
  root.PlannerData = PlannerData;
  if (typeof module !== 'undefined' && module.exports) module.exports = PlannerData;
})(typeof globalThis !== 'undefined' ? globalThis : window);
