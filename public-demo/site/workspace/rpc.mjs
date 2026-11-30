export function workerClient(worker) {
  const pending = new Map();
  let sequence = 0;
  let closed = false;
  worker.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };
  function close(reason = new Error('Worker stopped')) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const request of pending.values()) request.reject(reason);
    pending.clear();
  }
  worker.onerror = event => close(new Error(event.message || 'Worker failed'));
  worker.onmessageerror = () => close(new Error('Worker message could not be read'));
  return {
    call(method, value, transfer = []) {
      if (closed) return Promise.reject(new Error('Worker stopped'));
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        try {
          worker.postMessage({ id, method, value }, transfer);
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    close,
  };
}
