// Public endpoint address only. Authentication is verified server-side; never
// place API keys, Tailscale auth keys, or other secrets in this file.
window.PRISM_REMOTE_AI = {
  // Port 10000 is the public Tailscale Funnel route to the PRISM queue
  // (the tailnet only allows funnel on 443, 8443 and 10000).
  // (Plain 443 on this host serves other apps, not the queue.)
  baseUrl: "https://vics-imac-1.tail37b4f2.ts.net:10000"
};
