import type { HelpArticle } from '../../types';
import { Btn, Field, H2, H3, Note, P, Path, Role, SeeAlso, UL, Warn } from '../../prose';

/**
 * Everything here is traceable to backend/src/routes/auth.ts (register, login, logout,
 * providers, the Google redirect and its callback), to backend/src/create-admin.ts, to
 * Login.tsx and Register.tsx in frontend/src/pages, and to the avatar dropdown in
 * components/AppLayout.tsx. Error wording is quoted from the server constants, because that
 * is the text a reader arrives here holding.
 */
export const article: HelpArticle = {
  slug: 'signing-in-and-your-account',
  title: 'Signing in and your account',
  group: 'getting-started',
  summary:
    'The two ways an account comes into existence, how to sign in, and what can be done when the password is gone.',
  keywords: [
    'log in',
    'logon',
    'sso',
    'google',
    'oauth',
    'password',
    'reset',
    'forgotten',
    'sign up',
    'signup',
    'create account',
    'logout',
  ],
  /*
   * Deliberately empty. `appRoutes` exists to drive the header help button, and that button
   * lives in AppLayout — which the sign-in and register screens render OUTSIDE, on purpose,
   * because they carry no app chrome. Listing them here would be dead configuration that reads
   * as coverage: articlesForRoute could never match it.
   *
   * This article is reached from the help index and from See also links instead. If a help
   * affordance is ever added to the auth screens, put those two paths back.
   */
  appRoutes: [],
  body: () => (
    <>
      <P>
        A TurboPLM deployment is a single installation with a single list of accounts. There are
        no organisations or workspaces inside it: everyone who signs in is looking at the same
        parts, and what differs between people is their role.
      </P>
      <P>
        There are two ways an account comes into existence. Either you register yourself on the
        registration form, which gives you whatever role the deployment grants to
        self-registration, or whoever runs the deployment creates it from the command line with
        the <Path>create-admin</Path> script. An address can hold one account, so there is no
        account switcher.
      </P>

      <Note>
        An administrator cannot create an account for you.{' '}
        <Path>Admin &rsaquo; Users</Path> lists everyone and changes roles; it has no button that
        makes a new user, and there are no emailed invitations. Someone who needs an account
        either registers, or has one made for them with the script —{' '}
        <Path>node dist/create-admin.js &lt;email&gt; &lt;password&gt; [&quot;Full Name&quot;]</Path>,
        run on the server, which refuses a password shorter than 12 characters.
      </Note>

      <H2>Registering an account</H2>
      <P>
        The sign-in page ends with &ldquo;No account? Create one&rdquo;, and that link opens the
        registration form. It asks for <Field>Name</Field>, <Field>Email</Field>,{' '}
        <Field>Password</Field> and <Field>Confirm password</Field>, then{' '}
        <Btn>Create account</Btn> signs you in.
      </P>
      <P>
        The password must be at least 8 characters, the name at least 2, and an address that
        already has an account is refused with &ldquo;An account with this email already
        exists&rdquo;.
      </P>
      <P>
        Registering does not make you an administrator. The account is created as a read-only{' '}
        <Role>VIEWER</Role>, so a deployment reachable from the internet cannot be edited by
        strangers who sign themselves up; a deployment that wants visitors to be able to change
        data is started with <Path>REGISTRATION_ROLE=ENGINEER</Path> and registers them as{' '}
        <Role>ENGINEER</Role> instead. <Role>ADMIN</Role> is not reachable by registering under
        any setting: an existing administrator raises the role afterwards under{' '}
        <Path>Admin &rsaquo; Users</Path>, and the first administrator of all comes from the{' '}
        <Path>create-admin</Path> script or the demo seed.
      </P>
      <Note>
        Self-registration can be switched off on a deployment. Where it is, the{' '}
        <Btn>Create account</Btn> button answers &ldquo;Self-registration is disabled — ask an
        administrator for an account&rdquo;.
      </Note>

      <H2>Signing in</H2>
      <P>
        Enter <Field>Email</Field> and <Field>Password</Field> and press <Btn>Sign in</Btn>. A
        wrong address and a wrong password give the same &ldquo;Invalid email or password&rdquo;,
        so there is no reading anything into which half was wrong.
      </P>

      <H3>Continue with Google</H3>
      <P>
        <Btn>Continue with Google</Btn> appears on the sign-in and registration pages only where
        the deployment has Google credentials configured. If you do not see the button, this
        deployment has not set it up.
      </P>
      <P>
        A first-time Google sign-in is matched to an existing account by address: if one is
        already there, the Google identity is attached to it and your password goes on working,
        and if there is none, an account is created with the same role self-registration grants.
        The address has to be verified at Google — an unverified one is sent back to the sign-in
        page rather than allowed to claim the matching account.
      </P>
      <Note>
        Switching self-registration off does not close the Google path: it refuses the
        registration form only. A deployment that is to issue no new accounts at all has to leave
        Google sign-in unconfigured as well.
      </Note>

      <H2>Forgotten password</H2>
      <P>
        There is no password reset, and no way to change your own password from inside the app.
        The sign-in page has no <Btn>Forgot your password?</Btn> link because there is nothing
        behind it.
      </P>
      <Warn>
        Getting back in needs whoever runs the deployment: either the password hash is reset
        directly in the database, or the <Path>create-admin</Path> script is re-run for the same
        address, which sets a new password — and also makes that account an{' '}
        <Role>ADMIN</Role>, whatever role it held before.
      </Warn>

      <H2>The avatar menu</H2>
      <P>
        Your name and picture sit at the right-hand end of the header. Clicking them opens two
        items:
      </P>
      <UL
        items={[
          <>
            <Path>Your profile</Path> — your own name, address, role and sign-in method,
            read-only, and your AI provider key. Every account can open it, not only
            administrators.
          </>,
          <>
            <Path>Sign out</Path> — ends the session and returns you to the sign-in page.
          </>,
        ]}
      />

      <SeeAlso
        slugs={['finding-your-way-around', 'using-help']}
      />
    </>
  ),
};
