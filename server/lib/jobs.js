import { newId, now } from "./util.js";

/**
 * Long running work (auto-labeling, version generation, imports, sync) runs as a job. Clients poll the job or listen
 * to the "job" event on /api/events. Jobs live in memory; the last 50 are kept.
 */
export class JobManager {
  constructor(events) {
    this.events = events;
    this.jobs = new Map();
  }

  start(kind, projectId, title, fn) {
    const job = {
      id: newId(10),
      kind,
      projectId,
      title,
      state: "running",
      done: 0,
      total: 0,
      current: null,
      message: "",
      errors: [],
      result: null,
      startedAt: now(),
      finishedAt: null,
      cancelRequested: false,
    };
    this.jobs.set(job.id, job);
    this.trim();
    const ctx = {
      job,
      get cancelled() {
        return job.cancelRequested;
      },
      progress: (done, total, current) => {
        job.done = done;
        if (total != null) job.total = total;
        if (current !== undefined) job.current = current;
        this.publish(job);
      },
      message: (m) => {
        job.message = m;
        this.publish(job);
      },
      error: (m) => {
        if (job.errors.length < 200) job.errors.push(String(m));
      },
    };
    this.publish(job, true);
    Promise.resolve()
      .then(() => fn(ctx))
      .then((result) => {
        job.result = result ?? null;
        job.state = job.cancelRequested ? "cancelled" : "done";
      })
      .catch((err) => {
        job.state = "failed";
        job.message = err?.message || String(err);
      })
      .finally(() => {
        job.finishedAt = now();
        job.current = null;
        this.publish(job, true);
      });
    return job;
  }

  trim(keep = 50) {
    const finished = [...this.jobs.values()].filter((j) => j.state !== "running");
    for (const j of finished.slice(0, Math.max(0, this.jobs.size - keep))) this.jobs.delete(j.id);
  }

  get(id) {
    return this.jobs.get(id) || null;
  }

  list(projectId) {
    return [...this.jobs.values()].filter((j) => !projectId || j.projectId === projectId).reverse();
  }

  cancel(id) {
    const j = this.jobs.get(id);
    if (j && j.state === "running") j.cancelRequested = true;
    return j;
  }

  publish(job, force = false) {
    // progress events are throttled to ~5 per second per job
    const t = Date.now();
    if (!force && job._last && t - job._last < 200) return;
    job._last = t;
    const { _last, ...pub } = job;
    this.events?.emit("change", { type: "job", projectId: job.projectId, job: pub });
  }
}

export const publicJob = (j) => {
  if (!j) return null;
  const { _last, ...pub } = j;
  return pub;
};
