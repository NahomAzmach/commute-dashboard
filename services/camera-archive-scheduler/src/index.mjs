async function triggerCapture(env) {
  try {
    const response = await fetch(env.CAPTURE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CAMERA_ARCHIVE_CRON_SECRET}` },
      signal: AbortSignal.timeout(200_000),
    });
    const body = await response.text();
    if (!response.ok) {
      console.error(`Scheduled camera capture returned HTTP ${response.status}: ${body.slice(0, 1000)}`);
      return;
    }
    const result = JSON.parse(body);
    if (result.ok !== true) {
      console.error(`Scheduled camera capture had partial failures: ${body.slice(0, 2000)}`);
      return;
    }
    console.log(`Scheduled camera capture completed: ${body.slice(0, 2000)}`);
  } catch (error) {
    console.error('Scheduled camera capture request failed:', error);
  }
}

export default {
  scheduled(_controller, env, context) {
    context.waitUntil(triggerCapture(env));
  },
};
