// Fetch helper shared by every page. Retries 503s (Lambda throttling) with backoff.
async function api(method, path, { body, headers = {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(window.API_URL + path, {
      method,
      headers: body ? { "content-type": "application/json", ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 503 && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 500 + Math.random() * 250));
      continue;
    }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }
}
// Live updates: the WebSocket only says "changed"; the page re-fetches as usual.
// Polling keeps running, so a blocked or dropped socket just means slower updates.
// onLive(true/false) runs as the socket connects and drops, e.g. to show a "Live" marker.
function subscribe(queueId, onChange, onLive = () => {}) {
  if (!window.WS_URL) return;  // e.g. local deploys: no WebSocket API
  const connect = () => {
    const socket = new WebSocket(`${window.WS_URL}?queueId=${encodeURIComponent(queueId)}`);
    socket.onopen = () => onLive(true);
    socket.onmessage = () => onChange();
    socket.onclose = () => {
      onLive(false);
      setTimeout(connect, 5000);  // reconnect after drops (phone sleep, Wi-Fi)
    };
  };
  connect();
}
