import webpush from "npm:web-push@3.6.7";

const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const api = Deno.env.get("SUPABASE_URL")! + "/rest/v1/";
const schedulerSecret = Deno.env.get("DAFTER_SCHEDULER_SECRET");

type DuePush = {
  owner: string;
  endpoint: string;
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  reminder_date: string;
};

function allowedEndpoint(value: string) {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port &&
    (["fcm.googleapis.com", "updates.push.services.mozilla.com"].includes(url.hostname) ||
      url.hostname.endsWith(".push.apple.com") ||
      url.hostname.endsWith(".notify.windows.com"));
}

function rest(path: string, method = "GET", body?: unknown) {
  return fetch(api + path, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST" || !schedulerSecret ||
      request.headers.get("x-dafter-scheduler") !== schedulerSecret) {
    return new Response(null, { status: 403 });
  }

  const queue = await rest("rpc/dafter_due_pushes", "POST", {});
  if (!queue.ok) return new Response(null, { status: 500 });
  const jobs: DuePush[] = await queue.json();
  let delivered = 0;
  for (const job of jobs) {
    try {
      if (job.subscription.endpoint !== job.endpoint || !allowedEndpoint(job.endpoint)) continue;
      await webpush.sendNotification(job.subscription, JSON.stringify({
        body: "في اشتراك يحتاج متابعة بتاريخ " + job.reminder_date + ". افتح موجيتال للتفاصيل.",
      }), {
        TTL: 3600,
        timeout: 5000,
        vapidDetails: {
          subject: "https://mostafajbali.github.io/dafter/",
          publicKey: Deno.env.get("DAFTER_VAPID_PUBLIC")!,
          privateKey: Deno.env.get("DAFTER_VAPID_PRIVATE")!,
        },
      });
      const saved = await rest("dafter_push_sent", "POST", {
        owner: job.owner, endpoint: job.endpoint, reminder_date: job.reminder_date,
      });
      if (saved.ok) delivered++;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        const filter = new URLSearchParams({ owner: "eq." + job.owner, endpoint: "eq." + job.endpoint });
        await rest("dafter_push_devices?" + filter, "DELETE");
      }
    }
  }
  return Response.json({ checked: jobs.length, delivered });
});
