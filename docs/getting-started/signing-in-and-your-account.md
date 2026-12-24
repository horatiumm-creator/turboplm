# Signing in and your account

The two ways an account comes into existence, how to sign in, and what can be done when the password is gone.

---

A TurboPLM deployment is a single installation with a single list of accounts. There are no organisations or workspaces inside it: everyone who signs in is looking at the same parts, and what differs between people is their role.

There are two ways an account comes into existence. Either you register yourself on the registration form, which gives you whatever role the deployment grants to self-registration, or whoever runs the deployment creates it from the command line with the `create-admin` script. An address can hold one account, so there is no account switcher.

> [!NOTE]
> An administrator cannot create an account for you. `Admin &rsaquo; Users` lists everyone and changes roles; it has no button that makes a new user, and there are no emailed invitations. Someone who needs an account either registers, or has one made for them with the script — `node dist/create-admin.js &lt;email&gt; &lt;password&gt; [&quot;Full Name&quot;]`, run on the server, which refuses a password shorter than 12 characters.

## Registering an account

The sign-in page ends with &ldquo;No account? Create one&rdquo;, and that link opens the registration form. It asks for `Name`, `Email`, `Password` and `Confirm password`, then **Create account** signs you in.

The password must be at least 8 characters, the name at least 2, and an address that already has an account is refused with &ldquo;An account with this email already exists&rdquo;.

Registering does not make you an administrator. The account is created as a read-only **VIEWER**, so a deployment reachable from the internet cannot be edited by strangers who sign themselves up; a deployment that wants visitors to be able to change data is started with `REGISTRATION_ROLE=ENGINEER` and registers them as **ENGINEER** instead. **ADMIN** is not reachable by registering under any setting: an existing administrator raises the role afterwards under `Admin &rsaquo; Users`, and the first administrator of all comes from the `create-admin` script or the demo seed.

> [!NOTE]
> Self-registration can be switched off on a deployment. Where it is, the **Create account** button answers &ldquo;Self-registration is disabled — ask an administrator for an account&rdquo;.

## Signing in

Enter `Email` and `Password` and press **Sign in**. A wrong address and a wrong password give the same &ldquo;Invalid email or password&rdquo;, so there is no reading anything into which half was wrong.

### Continue with Google

**Continue with Google** appears on the sign-in and registration pages only where the deployment has Google credentials configured. If you do not see the button, this deployment has not set it up.

A first-time Google sign-in is matched to an existing account by address: if one is already there, the Google identity is attached to it and your password goes on working, and if there is none, an account is created with the same role self-registration grants. The address has to be verified at Google — an unverified one is sent back to the sign-in page rather than allowed to claim the matching account.

> [!NOTE]
> Switching self-registration off does not close the Google path: it refuses the registration form only. A deployment that is to issue no new accounts at all has to leave Google sign-in unconfigured as well.

## Forgotten password

There is no password reset, and no way to change your own password from inside the app. The sign-in page has no **Forgot your password?** link because there is nothing behind it.

> [!WARNING]
> Getting back in needs whoever runs the deployment: either the password hash is reset directly in the database, or the `create-admin` script is re-run for the same address, which sets a new password — and also makes that account an **ADMIN**, whatever role it held before.

## The avatar menu

Your name and picture sit at the right-hand end of the header. Clicking them opens two items:

- `Your profile` — your own name, address, role and sign-in method, read-only, and your AI provider key. Every account can open it, not only administrators.
- `Sign out` — ends the session and returns you to the sign-in page.

## See also

- [Finding your way around](../getting-started/finding-your-way-around.md)
- [Using this help](../getting-started/using-help.md)
