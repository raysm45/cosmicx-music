// Rebrand aivy -> cosmicx: pindahkan data lokal lama (setting, state player, persetujuan cookie, dll.)
// ke key baru supaya pengguna lama tidak kehilangan pengaturannya. Dijalankan sekali, paling awal.
const OLD = /^aivy([_.:])/;

function migrate(store) {
  try {
    const moves = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && OLD.test(k)) moves.push(k);
    }
    for (const k of moves) {
      const next = k.replace(OLD, "cosmicx$1");
      if (store.getItem(next) === null) store.setItem(next, store.getItem(k));
      store.removeItem(k);
    }
  } catch {}
}

if (typeof window !== "undefined") {
  migrate(window.localStorage);
  migrate(window.sessionStorage);
}
