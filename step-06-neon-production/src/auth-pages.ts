export function renderSignInPage(query: string): string {
  const safeQuery = query.replace(/</g, "&lt;");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Stockroom — Sign In</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 24px; width: 100%; max-width: 360px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 13px; color: #94a3b8; margin: 0 0 16px; }
    label { display: block; font-size: 12px; color: #cbd5e1; margin-bottom: 10px; }
    input { width: 100%; box-sizing: border-box; padding: 8px 10px; margin-top: 4px; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }
    button { width: 100%; padding: 10px; border: 0; border-radius: 6px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; margin-top: 8px; }
    button.secondary { background: #334155; }
    .msg { font-size: 12px; margin-top: 10px; color: #fca5a5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Stockroom MCP Sign In</h1>
    <p>Sign in or create an account to authorize this MCP client.</p>
    <form id="f">
      <label>Name (for new account)<input id="name" type="text" value="Abdullah" /></label>
      <label>Email<input id="email" type="email" required placeholder="you@stockroom.dev" /></label>
      <label>Password<input id="password" type="password" required minlength="8" placeholder="Min 8 characters" /></label>
      <button type="submit">Sign In</button>
      <button type="button" class="secondary" id="signup">Create Account &amp; Continue</button>
      <div class="msg" id="msg"></div>
    </form>
  </div>
  <script>
    const qs = ${JSON.stringify(safeQuery)};
    const msg = document.getElementById("msg");
    async function finishAuth(endpoint, payload) {
      msg.textContent = "Authenticating...";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        msg.textContent = data.message || data.error || "Authentication failed.";
        return;
      }
      const next = new URLSearchParams(qs).get("redirect") || ("/api/auth/oauth2/authorize" + qs);
      window.location.href = next;
    }
    document.getElementById("f").addEventListener("submit", (e) => {
      e.preventDefault();
      finishAuth("/api/auth/sign-in/email", {
        email: document.getElementById("email").value,
        password: document.getElementById("password").value,
      });
    });
    document.getElementById("signup").addEventListener("click", () => {
      finishAuth("/api/auth/sign-up/email", {
        name: document.getElementById("name").value || "Stockroom User",
        email: document.getElementById("email").value,
        password: document.getElementById("password").value,
      });
    });
  </script>
</body>
</html>`;
}

export function renderConsentPage(query: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Stockroom — Authorize Client</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 24px; width: 100%; max-width: 360px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 13px; color: #94a3b8; margin: 0 0 16px; }
    button { width: 100%; padding: 10px; border: 0; border-radius: 6px; background: #16a34a; color: #fff; font-weight: 600; cursor: pointer; }
    .msg { font-size: 12px; margin-top: 10px; color: #fca5a5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize Stockroom Access</h1>
    <p>Allow this client to access your Stockroom company workspace via MCP?</p>
    <button id="approve">Approve &amp; Connect</button>
    <div class="msg" id="msg"></div>
  </div>
  <script>
    const params = new URLSearchParams(${JSON.stringify(query)});
    document.getElementById("approve").addEventListener("click", async () => {
      const res = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          accept: true,
          scope: params.get("scope") || undefined,
          oauth_query: window.location.search.slice(1),
        }),
      });
      const data = await res.json().catch(() => ({}));
      const target = data.redirectURI || data.redirect_uri || data.url;
      if (target) {
        window.location.href = target;
      } else {
        document.getElementById("msg").textContent = data.message || data.error_description || JSON.stringify(data);
      }
    });
  </script>
</body>
</html>`;
}
