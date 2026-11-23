// One in-flight canvas/text render across the viewer, including cancelled jobs.
export class RenderQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run(task: () => Promise<void>) {
    const next = this.tail.then(task);
    this.tail = next.catch(() => {});
    return next;
  }
}
