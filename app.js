const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

let currentUser = null;
let profileTimezone = "UTC";

const logoutButton = document.getElementById("logout-button");
logoutButton.addEventListener("click", async () => {
  await supabaseClient.auth.signOut();
  window.location.href = "index.html";
});

async function init() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) {
    window.location.href = "index.html";
    return;
  }
  currentUser = session.user;
  document.getElementById("welcome-message").textContent = `Logged in as ${currentUser.email}`;

  await ensureProfile();
  setUpGoalForm();
  await loadGoals();
}

// ---- Profile: create one only if missing, never touch an existing timezone ----

async function ensureProfile() {
  const { data: existing, error: fetchError } = await supabaseClient
    .from("profiles")
    .select("timezone")
    .eq("id", currentUser.id)
    .maybeSingle();

  if (fetchError) {
    console.error("Could not check profile:", fetchError.message);
    return;
  }

  if (existing) {
    profileTimezone = existing.timezone;
    return;
  }

  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { error: insertError } = await supabaseClient
    .from("profiles")
    .insert({ id: currentUser.id, timezone: browserTimezone });

  if (insertError) {
    console.error("Could not create profile:", insertError.message);
    return;
  }

  profileTimezone = browserTimezone;
}

// ---- Small helpers ----

function todayInTimezone(timezone) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

function formatDate(dateStr) {
  return dateStr || "—";
}

function capitalize(word) {
  if (!word) return "";
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function showPageStatus(message, isError) {
  const el = document.getElementById("page-status");
  el.textContent = message;
  el.className = isError ? "status-message error" : "status-message success";
}

// ---- Goal list ----

async function loadGoals() {
  const listEl = document.getElementById("goals-list");
  listEl.innerHTML = `<p class="status-message">Loading your goals…</p>`;

  const { data, error } = await supabaseClient
    .from("goals")
    .select("id, title, description, goal_type, status, target_date, start_date")
    .order("created_at", { ascending: false });

  if (error) {
    listEl.innerHTML = `<p class="status-message error">Could not load goals: ${error.message}</p>`;
    return;
  }

  if (!data || data.length === 0) {
    listEl.innerHTML = `<p class="status-message">No goals yet — create your first one above.</p>`;
    return;
  }

  listEl.innerHTML = "";
  data.forEach((goal) => {
    const card = document.createElement("div");
    card.className = "goal-card";
    renderGoalDisplay(card, goal);
    listEl.appendChild(card);
  });
}

function checkIfListEmpty() {
  const listEl = document.getElementById("goals-list");
  if (listEl.children.length === 0) {
    listEl.innerHTML = `<p class="status-message">No goals yet — create your first one above.</p>`;
  }
}

function renderGoalDisplay(card, goal) {
  card.innerHTML = `
    <div class="goal-card-header">
      <h3>${escapeHtml(goal.title)}</h3>
      <div class="badges">
        <span class="badge">${capitalize(goal.goal_type)}</span>
        <span class="badge">${capitalize(goal.status)}</span>
      </div>
    </div>
    ${goal.description ? `<p class="goal-card-description">${escapeHtml(goal.description)}</p>` : ""}
    <p class="goal-card-meta">Target date: ${formatDate(goal.target_date)}${
      goal.goal_type === "avoidance" ? ` · Tracking since: ${formatDate(goal.start_date)}` : ""
    }</p>
    <div class="goal-card-actions">
      <button type="button" class="edit-button">Edit</button>
      <button type="button" class="delete-button">Delete</button>
      <button type="button" class="milestones-toggle">Milestones ▾</button>
    </div>
    <div class="milestones-section" style="display: none;"></div>
  `;

  card.querySelector(".edit-button").addEventListener("click", () => {
    renderGoalEdit(card, goal);
  });

  card.querySelector(".delete-button").addEventListener("click", async (event) => {
    const confirmed = confirm(
      `Delete "${goal.title}"? This will also permanently delete its milestones, tasks, and progress. This cannot be undone.`
    );
    if (!confirmed) return;

    const button = event.currentTarget;
    button.disabled = true;
    card.querySelector(".edit-button").disabled = true;

    const { error } = await supabaseClient.from("goals").delete().eq("id", goal.id);

    if (error) {
      showPageStatus(`Could not delete goal: ${error.message}`, true);
      button.disabled = false;
      card.querySelector(".edit-button").disabled = false;
      return;
    }

    showPageStatus(`"${goal.title}" was deleted.`, false);
    card.remove();
    checkIfListEmpty();
  });

  const milestonesToggle = card.querySelector(".milestones-toggle");
  const milestonesSection = card.querySelector(".milestones-section");
  let milestonesLoaded = false;

  milestonesToggle.addEventListener("click", async () => {
    const isHidden = milestonesSection.style.display === "none";
    if (isHidden) {
      milestonesSection.style.display = "block";
      milestonesToggle.textContent = "Milestones ▴";
      if (!milestonesLoaded) {
        await loadMilestones(milestonesSection, goal);
        milestonesLoaded = true;
      }
    } else {
      milestonesSection.style.display = "none";
      milestonesToggle.textContent = "Milestones ▾";
    }
  });
}

function renderGoalEdit(card, goal) {
  card.innerHTML = `
    <form class="goal-edit-form">
      <label>Title</label>
      <input type="text" class="edit-title" value="${escapeHtml(goal.title)}" required />

      <label>Description (optional)</label>
      <textarea class="edit-description" rows="2">${escapeHtml(goal.description || "")}</textarea>

      <label>Target date (optional)</label>
      <input type="date" class="edit-target-date" value="${goal.target_date || ""}" />

      <div class="goal-card-actions">
        <button type="submit" class="save-button">Save</button>
        <button type="button" class="cancel-button">Cancel</button>
      </div>
      <p class="form-message"></p>
    </form>
  `;

  const form = card.querySelector(".goal-edit-form");
  const messageEl = card.querySelector(".form-message");
  const saveButton = card.querySelector(".save-button");

  card.querySelector(".cancel-button").addEventListener("click", () => {
    renderGoalDisplay(card, goal);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;

    const title = card.querySelector(".edit-title").value.trim();
    if (!title) {
      messageEl.textContent = "Title can't be empty.";
      messageEl.className = "form-message error";
      return;
    }

    const description = card.querySelector(".edit-description").value.trim();
    const targetDate = card.querySelector(".edit-target-date").value;

    saveButton.disabled = true;
    saveButton.textContent = "Saving…";

    const { data, error } = await supabaseClient
      .from("goals")
      .update({
        title,
        description: description || null,
        target_date: targetDate || null,
      })
      .eq("id", goal.id)
      .select()
      .single();

    if (error) {
      messageEl.textContent = error.message;
      messageEl.className = "form-message error";
      saveButton.disabled = false;
      saveButton.textContent = "Save";
      return;
    }

    showPageStatus("Goal updated.", false);
    renderGoalDisplay(card, data);
  });
}

// ---- Milestones ----

async function loadMilestones(milestonesContainer, goal) {
  milestonesContainer.innerHTML = `<p class="status-message">Loading milestones…</p>`;

  const { data, error } = await supabaseClient
    .from("milestones")
    .select("id, title, description, order_index, target_date, status, completed_at")
    .eq("goal_id", goal.id)
    .order("order_index", { ascending: true });

  if (error) {
    milestonesContainer.innerHTML = `<p class="status-message error">Could not load milestones: ${error.message}</p>`;
    return;
  }

  renderMilestonesSection(milestonesContainer, goal, data || []);
}

function renderMilestonesSection(milestonesContainer, goal, milestones) {
  milestonesContainer.innerHTML = "";

  if (goal.goal_type === "pursuit") {
    const progressEl = document.createElement("p");
    progressEl.className = "milestone-progress";
    if (milestones.length === 0) {
      progressEl.textContent = "No milestones yet.";
    } else {
      const completed = milestones.filter((m) => m.status === "completed").length;
      const pct = Math.round((completed / milestones.length) * 100);
      progressEl.textContent = `${completed} of ${milestones.length} milestones completed (${pct}%)`;
    }
    milestonesContainer.appendChild(progressEl);
  }

  const listEl = document.createElement("div");
  listEl.className = "milestone-list";
  milestonesContainer.appendChild(listEl);

  if (milestones.length === 0 && goal.goal_type !== "pursuit") {
    listEl.innerHTML = `<p class="status-message">No milestones yet.</p>`;
  }

  milestones.forEach((milestone) => {
    const row = document.createElement("div");
    row.className = "milestone-row";
    renderMilestoneRow(row, milestone, goal, milestonesContainer);
    listEl.appendChild(row);
  });

  const addForm = document.createElement("form");
  addForm.className = "milestone-add-form";
  addForm.innerHTML = `
    <label>New milestone title</label>
    <input type="text" class="new-milestone-title" required />
    <label>Description (optional)</label>
    <textarea class="new-milestone-description" rows="2"></textarea>
    <label>Target date (optional)</label>
    <input type="date" class="new-milestone-target-date" />
    <button type="submit" class="add-milestone-submit">Add milestone</button>
    <p class="form-message"></p>
  `;
  milestonesContainer.appendChild(addForm);

  const addSubmit = addForm.querySelector(".add-milestone-submit");
  const addMessage = addForm.querySelector(".form-message");

  addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (addSubmit.disabled) return;

    const title = addForm.querySelector(".new-milestone-title").value.trim();
    if (!title) {
      addMessage.textContent = "Title can't be empty.";
      addMessage.className = "form-message error";
      return;
    }

    const description = addForm.querySelector(".new-milestone-description").value.trim();
    const targetDate = addForm.querySelector(".new-milestone-target-date").value;
    const nextOrderIndex = milestones.length > 0 ? Math.max(...milestones.map((m) => m.order_index)) + 1 : 0;

    addSubmit.disabled = true;
    addSubmit.textContent = "Adding…";

    const { error } = await supabaseClient.from("milestones").insert({
      goal_id: goal.id,
      user_id: currentUser.id,
      title,
      description: description || null,
      target_date: targetDate || null,
      order_index: nextOrderIndex,
    });

    if (error) {
      addMessage.textContent = error.message;
      addMessage.className = "form-message error";
      addSubmit.disabled = false;
      addSubmit.textContent = "Add milestone";
      return;
    }

    showPageStatus("Milestone added.", false);
    await loadMilestones(milestonesContainer, goal);
  });
}

function renderMilestoneRow(row, milestone, goal, milestonesContainer) {
  row.innerHTML = `
    <div class="milestone-row-main">
      <input type="checkbox" class="milestone-checkbox" ${milestone.status === "completed" ? "checked" : ""} />
      <div class="milestone-row-text">
        <p class="milestone-title ${milestone.status === "completed" ? "completed" : ""}">${escapeHtml(milestone.title)}</p>
        ${milestone.description ? `<p class="milestone-description">${escapeHtml(milestone.description)}</p>` : ""}
        <p class="milestone-meta">Target date: ${formatDate(milestone.target_date)}${
          milestone.status === "completed" && milestone.completed_at
            ? ` · Completed ${formatDate(milestone.completed_at.slice(0, 10))}`
            : ""
        }</p>
      </div>
    </div>
    <div class="milestone-row-actions">
      <button type="button" class="milestone-edit-button">Edit</button>
      <button type="button" class="milestone-delete-button">Delete</button>
    </div>
  `;

  const checkbox = row.querySelector(".milestone-checkbox");
  checkbox.addEventListener("change", async () => {
    checkbox.disabled = true;
    const wantsComplete = checkbox.checked;

    const updates = wantsComplete
      ? { status: "completed", completed_at: new Date().toISOString() }
      : { status: "pending", completed_at: null };

    const { error } = await supabaseClient
      .from("milestones")
      .update(updates)
      .eq("id", milestone.id);

    if (error) {
      showPageStatus(`Could not update milestone: ${error.message}`, true);
      checkbox.checked = !wantsComplete;
      checkbox.disabled = false;
      return;
    }

    await loadMilestones(milestonesContainer, goal);
  });

  row.querySelector(".milestone-edit-button").addEventListener("click", () => {
    renderMilestoneEditRow(row, milestone, goal, milestonesContainer);
  });

  row.querySelector(".milestone-delete-button").addEventListener("click", async (event) => {
    const confirmed = confirm(
      `Delete "${milestone.title}"? Any tasks attached to it will remain under this goal, just no longer linked to this milestone. This cannot be undone.`
    );
    if (!confirmed) return;

    const button = event.currentTarget;
    button.disabled = true;
    row.querySelector(".milestone-edit-button").disabled = true;

    const { error } = await supabaseClient.from("milestones").delete().eq("id", milestone.id);

    if (error) {
      showPageStatus(`Could not delete milestone: ${error.message}`, true);
      button.disabled = false;
      row.querySelector(".milestone-edit-button").disabled = false;
      return;
    }

    showPageStatus(`"${milestone.title}" was deleted.`, false);
    await loadMilestones(milestonesContainer, goal);
  });
}

function renderMilestoneEditRow(row, milestone, goal, milestonesContainer) {
  row.innerHTML = `
    <form class="milestone-edit-form">
      <label>Title</label>
      <input type="text" class="edit-milestone-title" value="${escapeHtml(milestone.title)}" required />
      <label>Description (optional)</label>
      <textarea class="edit-milestone-description" rows="2">${escapeHtml(milestone.description || "")}</textarea>
      <label>Target date (optional)</label>
      <input type="date" class="edit-milestone-target-date" value="${milestone.target_date || ""}" />
      <div class="milestone-row-actions">
        <button type="submit" class="save-button">Save</button>
        <button type="button" class="cancel-button">Cancel</button>
      </div>
      <p class="form-message"></p>
    </form>
  `;

  const form = row.querySelector(".milestone-edit-form");
  const messageEl = row.querySelector(".form-message");
  const saveButton = row.querySelector(".save-button");

  row.querySelector(".cancel-button").addEventListener("click", () => {
    renderMilestoneRow(row, milestone, goal, milestonesContainer);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;

    const title = row.querySelector(".edit-milestone-title").value.trim();
    if (!title) {
      messageEl.textContent = "Title can't be empty.";
      messageEl.className = "form-message error";
      return;
    }

    const description = row.querySelector(".edit-milestone-description").value.trim();
    const targetDate = row.querySelector(".edit-milestone-target-date").value;

    saveButton.disabled = true;
    saveButton.textContent = "Saving…";

    const { error } = await supabaseClient
      .from("milestones")
      .update({
        title,
        description: description || null,
        target_date: targetDate || null,
      })
      .eq("id", milestone.id);

    if (error) {
      messageEl.textContent = error.message;
      messageEl.className = "form-message error";
      saveButton.disabled = false;
      saveButton.textContent = "Save";
      return;
    }

    showPageStatus("Milestone updated.", false);
    await loadMilestones(milestonesContainer, goal);
  });
}

// ---- Create-goal form ----

function setUpGoalForm() {
  const goalForm = document.getElementById("goal-form");
  const goalTypeSelect = document.getElementById("goal-type");
  const startDateGroup = document.getElementById("start-date-group");
  const startDateInput = document.getElementById("start-date");
  const goalFormMessage = document.getElementById("goal-form-message");
  const goalFormSubmit = document.getElementById("goal-form-submit");

  goalTypeSelect.addEventListener("change", () => {
    if (goalTypeSelect.value === "avoidance") {
      startDateGroup.style.display = "block";
      if (!startDateInput.value) {
        startDateInput.value = todayInTimezone(profileTimezone);
      }
    } else {
      startDateGroup.style.display = "none";
    }
  });

  goalForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (goalFormSubmit.disabled) return;

    goalFormMessage.textContent = "";

    const title = document.getElementById("goal-title").value.trim();
    const goalType = goalTypeSelect.value;

    if (!title) {
      goalFormMessage.textContent = "Title can't be empty.";
      goalFormMessage.className = "form-message error";
      return;
    }
    if (!goalType) {
      goalFormMessage.textContent = "Please choose a goal type.";
      goalFormMessage.className = "form-message error";
      return;
    }

    const description = document.getElementById("goal-description").value.trim();
    const targetDate = document.getElementById("goal-target-date").value;

    const payload = {
      user_id: currentUser.id,
      title,
      goal_type: goalType,
      description: description || null,
      target_date: targetDate || null,
    };

    if (goalType === "avoidance") {
      payload.start_date = startDateInput.value || todayInTimezone(profileTimezone);
    }

    goalFormSubmit.disabled = true;
    goalFormSubmit.textContent = "Creating…";

    const { error } = await supabaseClient.from("goals").insert(payload);

    goalFormSubmit.disabled = false;
    goalFormSubmit.textContent = "Create goal";

    if (error) {
      goalFormMessage.textContent = error.message;
      goalFormMessage.className = "form-message error";
      return;
    }

    goalFormMessage.textContent = "Goal created.";
    goalFormMessage.className = "form-message success";
    goalForm.reset();
    startDateGroup.style.display = "none";
    await loadGoals();
  });
}

init();