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