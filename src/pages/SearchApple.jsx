import React from "react";
import { ChevronRight, Play, Pause, MoreHorizontal } from "lucide-react";
import { useUI, usePlayer } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { SmartCover } from "../lib/brand.jsx";
import { useTrackMenuItems } from "../components.jsx";

function artistLine(track) {
  const list = track.artists?.length ? track.artists : (track.artist ? [track.artist] : []);
  return list.map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean).join(", ");
}

// Judul section ala Apple Music: teks tebal + chevron kecil. Kalau onMore ada, seluruh judul bisa diklik.
export function AppleSection({ title, onMore, children }) {
  return (
    <section className="sa-section">
      {onMore ? (
        <button type="button" className="sa-title is-link" onClick={onMore}>
          <span>{title}</span>
          <ChevronRight size={18} />
        </button>
      ) : (
        <h2 className="sa-title"><span>{title}</span></h2>
      )}
      {children}
    </section>
  );
}

// Kartu "Top Results": thumbnail kiri, judul + "Jenis · Artis" di kanan. item = { type: "song" | "album" | "artist", data }
export function TopResultCard({ item }) {
  const { settings, t } = useUI();
  const { navigate } = useRouter();
  const { currentTrack, isPlaying, togglePlay, playRadio } = usePlayer();
  const en = settings.language === "en";
  const { type, data } = item;

  const isSong = type === "song";
  const isArtist = type === "artist";
  const isCurrent = isSong && currentTrack && currentTrack.id === data.id;

  const kindLabel = isSong ? (en ? "Song" : "Lagu") : isArtist ? t("artistLabel") : "Album";
  const subtitle = isSong
    ? artistLine(data)
    : isArtist
      ? ""
      : (data.artist?.name || data.artistLine || "");

  const title = isArtist ? data.name : data.title;
  const cover = isArtist ? data.image : data.cover;
  const seed = (isArtist ? "artist" : isSong ? "" : "album") + (data.id || "") + (title || "");

  const open = () => {
    if (isSong) {
      if (isCurrent) togglePlay();
      else playRadio(data, { type: "search" });
    } else if (isArtist) {
      navigate("artist", { params: { id: data.id || data.name } });
    } else {
      navigate("album", { params: { id: data.id } });
    }
  };

  return (
    <div
      className={`sa-top-card${isCurrent ? " is-current" : ""}`}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
    >
      <span className={`sa-top-art${isArtist ? " is-round" : ""}`}>
        <SmartCover src={cover} seed={seed} size={120} radius={isArtist ? 999 : 8} style={{ width: "100%", height: "100%" }} />
        {isSong && (
          <span className="sa-top-play">{isCurrent && isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</span>
        )}
      </span>
      <span className="sa-top-meta">
        <span className="sa-top-title">
          {data.explicit && <span className="aivy-explicit-badge" title="Explicit">E</span>}
          {title}
        </span>
        <span className="sa-top-sub">{kindLabel}{subtitle ? ` \u00b7 ${subtitle}` : ""}</span>
      </span>
    </div>
  );
}

// Artis bulat dengan nama di bawah (section Artists).
export function ArtistCircle({ artist }) {
  const { navigate } = useRouter();
  const open = () => navigate("artist", { params: { id: artist.id || artist.name } });
  return (
    <div
      className="sa-artist"
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
    >
      <span className="sa-artist-art">
        <SmartCover src={artist.image} seed={"artist" + (artist.id || artist.name)} size={160} radius={999} style={{ width: "100%", height: "100%" }} />
      </span>
      <span className="sa-artist-name">{artist.name}</span>
    </div>
  );
}

// Satu baris lagu ringkas (section Songs): cover kecil, judul, artis, dan menu "...".
export function SongCell({ track }) {
  const { openContextMenu, t } = useUI();
  const { currentTrack, isPlaying, togglePlay, playRadio } = usePlayer();
  const items = useTrackMenuItems(track);
  const isCurrent = currentTrack && currentTrack.id === track.id;

  const play = () => {
    if (isCurrent) togglePlay();
    else playRadio(track, { type: "search" });
  };
  const menu = (e) => { e.preventDefault(); e.stopPropagation(); openContextMenu(e.clientX, e.clientY, items); };

  return (
    <div className={`sa-song${isCurrent ? " is-current" : ""}`} onContextMenu={menu}>
      <button type="button" className="sa-song-thumb" onClick={play} aria-label={isCurrent && isPlaying ? t("pause") : t("play")}>
        <SmartCover src={track.cover} seed={track.id + track.title} size={44} radius={6} style={{ width: "100%", height: "100%" }} />
        <span className="sa-song-hover">{isCurrent && isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</span>
      </button>
      <div className="sa-song-meta" onClick={play}>
        <span className="sa-song-title">
          <span className="txt">{track.title}</span>
          {track.explicit && <span className="aivy-explicit-badge" title="Explicit">E</span>}
        </span>
        <span className="sa-song-artist">{artistLine(track) || "\u2014"}</span>
      </div>
      <button type="button" className="sa-song-more" onClick={menu} aria-label={t("menuMore")}>
        <MoreHorizontal size={16} />
      </button>
    </div>
  );
}
