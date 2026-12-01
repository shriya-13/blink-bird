// Talks to the Blink Bird server's REST API.
// If the game is opened without the server (a plain file, GitHub Pages), every
// call quietly returns null and the game hides the leaderboard.

let available = false;

/** Is the Blink Bird server behind this page? */
export async function detectServer() {
  if (location.protocol === "file:") return (available = false);
  try {
    const res = await fetch(new URL("api/health", location.href), { cache: "no-store" });
    available = res.ok && (await res.json()).ok === true;
  } catch {
    available = false;
  }
  return available;
}

export const hasServer = () => available;

export async function fetchLeaderboard() {
  if (!available) return null;
  try {
    const res = await fetch(new URL("api/leaderboard", location.href), { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** @returns {Promise<{rank: number|null} | null>} */
export async function submitScore({ name, score, mode, hard }) {
  if (!available || !(score > 0)) return null;
  try {
    const res = await fetch(new URL("api/scores", location.href), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, score, mode, hard })
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
