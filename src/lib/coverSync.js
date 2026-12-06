import { useEffect, useRef, useState } from "react";
import { sizedThumb } from "./brand.jsx";
import { extractFluidColors } from "./FluidBackground.jsx";
import { preloadImages } from "./imagePreload.js";

const MAX_WAIT_MS = 1400;
const READY_LIMIT = 80;

const readyKeys = new Set();
const pending = new Map();

const keyOf = (src, px) => `${px}|${src}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Lewat imagePreload: gambar di-decode, objeknya ditahan (bitmap tidak cepat dibuang) dan URL-nya dicatat
// sebagai "sudah termuat" sehingga <SmartCover> langsung tampil tanpa lazy-load / fade.
function loadDisplayImage(url) {
  return preloadImages([url], { high: true }).then(() => true, () => false);
}

export function isCoverReady(src, px = 520) {
  return !src || readyKeys.has(keyOf(src, px));
}

export function prepareCover(src, px = 520) {
  if (!src) return Promise.resolve();
  const key = keyOf(src, px);
  if (readyKeys.has(key)) return Promise.resolve();
  let work = pending.get(key);
  if (!work) {
    work = Promise.allSettled([loadDisplayImage(sizedThumb(src, px)), extractFluidColors(src)]).then(() => {
      if (readyKeys.size >= READY_LIMIT) readyKeys.delete(readyKeys.values().next().value);
      readyKeys.add(key);
      pending.delete(key);
    });
    pending.set(key, work);
  }
  return Promise.race([work, wait(MAX_WAIT_MS)]);
}

const pick = (t) => ({ cover: t?.cover || null, id: t?.id || "", title: t?.title, artist: t?.artist?.name });
const same = (a, b) => a.cover === b.cover && a.id === b.id && a.title === b.title && a.artist === b.artist;

export function useSyncedCoverTrack(track, px = 520) {
  const [snap, setSnap] = useState(() => pick(track));
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const seq = useRef(0);

  const cover = track?.cover || null;
  const id = track?.id || "";
  const title = track?.title;
  const artist = track?.artist?.name;

  useEffect(() => {
    const my = ++seq.current;
    const next = { cover, id, title, artist };
    const commit = () => setSnap((cur) => (same(cur, next) ? cur : next));

    if (!cover || cover === snapRef.current.cover || isCoverReady(cover, px)) { commit(); return; }
    prepareCover(cover, px).then(() => { if (my === seq.current) commit(); });
  }, [cover, id, title, artist, px]);

  return snap;
}
