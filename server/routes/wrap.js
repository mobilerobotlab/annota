/** Turns an async handler that returns a JSON-able value into an Express handler with error forwarding. */
export const wrap = (fn, status = 200) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.status(status).json(out);
  } catch (err) {
    next(err);
  }
};
