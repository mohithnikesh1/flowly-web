const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const loginForm = document.getElementById("login-form");
const messageEl = document.getElementById("auth-message");

// Already logged in? Skip straight to the app.
supabaseClient.auth.getSession().then(({ data: { session } }) => {
  if (session) {
    window.location.href = "app.html";
  }
});

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  messageEl.textContent = "";

  const email = document.getElementById("email").value;
  const password = document.getElementById("password").value;

  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error) {
    messageEl.textContent = error.message;
    return;
  }

  window.location.href = "app.html";
});