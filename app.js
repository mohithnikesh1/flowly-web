const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const welcomeEl = document.getElementById("welcome-message");
const logoutButton = document.getElementById("logout-button");

// Not logged in? Send back to the login screen.
supabaseClient.auth.getSession().then(({ data: { session } }) => {
  if (!session) {
    window.location.href = "index.html";
    return;
  }
  welcomeEl.textContent = `Logged in as ${session.user.email}`;
});

logoutButton.addEventListener("click", async () => {
  await supabaseClient.auth.signOut();
  window.location.href = "index.html";
});