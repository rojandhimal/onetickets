/**
 * Standalone Vite scanner shell. Cookie sessions and Origin checks require the web app
 * origin, so signed-in door staff use http://localhost:3000/door (S3-1). This app stays as
 * a dark-theme sandbox for camera work once it shares the web origin (or a rewrite).
 */
export function App() {
  const webDoor = (import.meta.env.VITE_WEB_URL as string | undefined) ?? 'http://localhost:3000';
  return (
    <main className="off">
      <div>
        <h1>OneTickets Scanner</h1>
        <p>
          Door staff sign in and pick an event on the web app, then scan there. Open{' '}
          <a href={`${webDoor.replace(/\/$/, '')}/door`}>{webDoor.replace(/\/$/, '')}/door</a>.
        </p>
        <p>
          Set VITE_FEATURE_CHECK_IN only when this app is served from the same origin as the session
          cookie.
        </p>
      </div>
    </main>
  );
}
