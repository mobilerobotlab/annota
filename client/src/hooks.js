import { useCallback, useEffect, useRef, useState } from "react";

/** Current hash route split into parts: "#/p/abc/images" -> ["p", "abc", "images"], plus the query. */
export function useRoute() {
  const read = () => {
    const h = window.location.hash.replace(/^#\/?/, "");
    const [p, q = ""] = h.split("?");
    return { parts: p.split("/").filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(q)) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (path, query) => {
  const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== "")).toString() : "";
  window.location.hash = `#/${path}${q ? `?${q}` : ""}`;
};

/** One shared EventSource for server-sent change events; handlers subscribe by type. */
const listeners = new Set();
let source = null;
function ensureSource() {
  if (source) return;
  source = new EventSource("/api/events");
  source.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    for (const l of listeners) l(msg);
  };
}

export function useEvents(handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    ensureSource();
    const l = (m) => ref.current(m);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
}

/** Loads data with an async function; reload() refetches. */
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(() => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    fn()
      .then((data) => n === seq.current && setState({ data, error: null, loading: false }))
      .catch((error) => n === seq.current && setState({ data: null, error, loading: false }));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  return { ...state, reload: load };
}

/** Calls fn at most once per `ms` (trailing call kept). */
export function useThrottle(fn, ms) {
  const t = useRef(null);
  const last = useRef(0);
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(
    (...args) => {
      const wait = ms - (Date.now() - last.current);
      clearTimeout(t.current);
      if (wait <= 0) {
        last.current = Date.now();
        ref.current(...args);
      } else
        t.current = setTimeout(() => {
          last.current = Date.now();
          ref.current(...args);
        }, wait);
    },
    [ms],
  );
}

export function useLocalStorage(key, initial) {
  const [v, setV] = useState(() => {
    try {
      const s = localStorage.getItem(key);
      return s == null ? initial : { ...initial, ...JSON.parse(s) };
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (patch) =>
      setV((old) => {
        const next = typeof patch === "function" ? patch(old) : { ...old, ...patch };
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* private mode */
        }
        return next;
      }),
    [key],
  );
  return [v, set];
}

/**
 * Light / dark theme. The choice is stored in localStorage ("theme"); until the user picks one the system setting
 * is used. index.html applies the stored theme before the first paint.
 */
export function useTheme() {
  const system = () => (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const [theme, setThemeState] = useState(() => document.documentElement.dataset.theme || localStorage.getItem("theme") || system());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const setTheme = useCallback((t) => {
    try {
      localStorage.setItem("theme", t);
    } catch {
      /* private mode */
    }
    setThemeState(t);
  }, []);
  return [theme, setTheme];
}
