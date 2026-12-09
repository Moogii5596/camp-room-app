import { useEffect, useState } from 'react';

/** Утгыг `ms` хугацаагаар хойшлуулна (хайлтын талбар). */
export function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}
