/* ==========================================================================
   日本声優名鑑 — SEIYUU ATLAS
   インタラクティブ制御モジュール（検索・絞り込み・音響波形・公式PV埋め込み・共演グラフ）
   ========================================================================== */

(function () {
  "use strict";

  const DATA = window.SEIYUU_ATLAS_DATA;
  if (!DATA) return;

  const { ERA_LABELS, OFFICIAL_PVS, SEIYUU_LIST, HISTORY_ERAS } = DATA;
  const ACTOR_BY_ID = new Map(SEIYUU_LIST.map((a) => [a.id, a]));

  /* ---------- Application State ---------- */
  const state = {
    query: "",
    era: "all",
    gender: "all",
    voice: "all",
    pvOnly: false,
    sort: "featured",
    theaterGenre: "all",
    activeWorkKey: "kimetsu",
    theaterPlaying: false,
    activeActorId: null,
    activeModalPvIdx: null,
    lastFocusedEl: null
  };

  /* ---------- Helpers ---------- */
  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeText(str) {
    return String(str || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function ytEmbedUrl(videoId) {
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`;
  }

  function ytWatchUrl(videoId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  function ytOfficialSearchUrl(workTitle, actorName) {
    const q = `${workTitle} 公式 PV ${actorName || ""}`.trim();
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  }

  function wikiUrl(name) {
    const clean = String(name || "").replace(/\s+/g, "");
    return `https://ja.wikipedia.org/wiki/${encodeURIComponent(clean)}`;
  }

  function agencySearchUrl(name, agency) {
    const q = `${name} ${agency} 公式プロフィール`;
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function countActorPVs(actor) {
    return actor.works.filter((w) => w.workKey && OFFICIAL_PVS[w.workKey]).length;
  }

  /* Deterministic Acoustic Waveform SVG (portrait-rights safe visual signature) */
  function buildWaveformSvg(actor) {
    const bars = 22;
    const [low, high] = actor.pitchRange || [30, 75];
    const spread = Math.max(15, high - low);
    const seed = actor.waveSeed || 17;
    const toneColor =
      actor.tone === "vermilion"
        ? "var(--vermilion)"
        : actor.tone === "brass"
          ? "var(--brass)"
          : actor.tone === "sage"
            ? "var(--sage)"
            : "var(--indigo)";

    let rects = "";
    for (let i = 0; i < bars; i++) {
      const t = i / (bars - 1);
      const envelope = Math.sin(t * Math.PI);
      const harmonic =
        0.5 +
        0.3 * Math.sin((i + 1) * (0.65 + (seed % 7) * 0.12) + seed) +
        0.2 * Math.cos((i + 2) * (0.4 + (spread / 120)));
      const h = Math.max(3, Math.round(3 + envelope * Math.max(0.2, harmonic) * 19));
      const y = Math.round((24 - h) / 2);
      const x = i * 5 + 1;
      const opacity = (0.38 + envelope * 0.62).toFixed(2);
      rects += `<rect x="${x}" y="${y}" width="3" height="${h}" rx="1.5" fill="${toneColor}" opacity="${opacity}"/>`;
    }
    return `<svg class="wave-svg" viewBox="0 0 112 24" aria-hidden="true">${rects}</svg>`;
  }

  /* Compute cast list for each OFFICIAL_PVS workKey */
  const WORK_CAST_MAP = new Map();
  Object.keys(OFFICIAL_PVS).forEach((k) => WORK_CAST_MAP.set(k, []));
  SEIYUU_LIST.forEach((actor) => {
    actor.works.forEach((w) => {
      if (w.workKey && WORK_CAST_MAP.has(w.workKey)) {
        WORK_CAST_MAP.get(w.workKey).push({
          actorId: actor.id,
          actorName: actor.name,
          role: w.role,
          year: w.year
        });
      }
    });
  });

  function getCoStars(actor) {
    const shared = new Map();
    actor.works.forEach((w) => {
      if (!w.workKey || !WORK_CAST_MAP.has(w.workKey)) return;
      const cast = WORK_CAST_MAP.get(w.workKey);
      const workTitle = OFFICIAL_PVS[w.workKey].title;
      cast.forEach((entry) => {
        if (entry.actorId === actor.id) return;
        if (!shared.has(entry.actorId)) {
          shared.set(entry.actorId, {
            actorId: entry.actorId,
            actorName: entry.actorName,
            works: [workTitle]
          });
        } else {
          const item = shared.get(entry.actorId);
          if (!item.works.includes(workTitle)) item.works.push(workTitle);
        }
      });
    });
    return Array.from(shared.values())
      .sort((a, b) => b.works.length - a.works.length)
      .slice(0, 14);
  }

  /* ---------- Search & Filtering ---------- */
  function actorSearchBlob(actor) {
    if (actor._blob) return actor._blob;
    const parts = [
      actor.name,
      actor.name.replace(/\s+/g, ""),
      actor.kana,
      actor.kana.replace(/\s+/g, ""),
      actor.romaji,
      actor.agency,
      actor.birthplace,
      ERA_LABELS[actor.era] || "",
      actor.voiceTypes.join(" "),
      actor.awards.join(" "),
      actor.bio,
      actor.works.map((w) => `${w.title} ${w.role} ${w.medium}`).join(" ")
    ];
    actor._blob = normalizeText(parts.join(" "));
    return actor._blob;
  }

  function getFilteredActors() {
    const tokens = normalizeText(state.query).split(" ").filter(Boolean);

    const list = SEIYUU_LIST.filter((actor) => {
      if (state.era !== "all" && actor.era !== state.era) return false;
      if (state.gender !== "all" && actor.gender !== state.gender) return false;
      if (state.voice !== "all" && !actor.voiceTypes.includes(state.voice)) return false;
      if (state.pvOnly && countActorPVs(actor) === 0) return false;

      if (tokens.length > 0) {
        const blob = actorSearchBlob(actor);
        for (let i = 0; i < tokens.length; i++) {
          if (!blob.includes(tokens[i])) return false;
        }
      }
      return true;
    });

    const sorted = list.slice();
    if (state.sort === "kana") {
      sorted.sort((a, b) => a.kana.localeCompare(b.kana, "ja"));
    } else if (state.sort === "debut-asc") {
      sorted.sort((a, b) => a.debutYear - b.debutYear);
    } else if (state.sort === "debut-desc") {
      sorted.sort((a, b) => b.debutYear - a.debutYear);
    } else if (state.sort === "pv-desc") {
      sorted.sort((a, b) => countActorPVs(b) - countActorPVs(a));
    }
    return sorted;
  }

  function hasActiveFilters() {
    return (
      Boolean(state.query.trim()) ||
      state.era !== "all" ||
      state.gender !== "all" ||
      state.voice !== "all" ||
      state.pvOnly ||
      state.sort !== "featured"
    );
  }

  /* ---------- Render Directory Cards ---------- */
  function renderDirectory() {
    const grid = document.getElementById("seiyuu-grid");
    const summary = document.getElementById("results-summary");
    const resetBtn = document.getElementById("reset-filters-btn");
    if (!grid) return;

    const actors = getFilteredActors();
    if (summary) {
      summary.innerHTML =
        actors.length === SEIYUU_LIST.length
          ? `全 <strong>${actors.length}</strong> 名を表示中`
          : `全 ${SEIYUU_LIST.length} 名中 <strong>${actors.length}</strong> 名が一致`;
    }
    if (resetBtn) {
      resetBtn.hidden = !hasActiveFilters();
    }

    if (actors.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <p>条件に一致する声優が見つかりませんでした。キーワードや絞り込み条件を変更してみてください。</p>
          <button type="button" class="btn btn-secondary" id="empty-reset-btn">すべての条件をリセット</button>
        </div>
      `;
      const emptyBtn = document.getElementById("empty-reset-btn");
      if (emptyBtn) emptyBtn.addEventListener("click", resetAllFilters);
      return;
    }

    const html = actors
      .map((actor) => {
        const pvCount = countActorPVs(actor);
        const eraLabel = ERA_LABELS[actor.era] || "";
        const topRoles = actor.works
          .slice(0, 3)
          .map(
            (w) => `
            <li class="card-role-item">
              <span class="card-role-work">${escHtml(w.title)}</span>
              <span class="card-role-char">${escHtml(w.role)}</span>
            </li>`
          )
          .join("");

        return `
          <button
            type="button"
            class="seiyuu-card"
            data-actor-id="${escHtml(actor.id)}"
            id="card-${escHtml(actor.id)}"
            aria-label="${escHtml(actor.name)}（${escHtml(actor.kana)}）の詳細プロフィールと登場作品を開く"
          >
            <div class="card-crest">
              <span class="hanko-mark tone-${escHtml(actor.tone)}" aria-hidden="true">${escHtml(actor.seal)}</span>
              <div class="card-head-meta">
                <div class="card-track-row">
                  <span class="card-track-id">${escHtml(actor.track)} · ${actor.gender === "female" ? "女性" : "男性"}</span>
                  <span class="era-tag era-${escHtml(actor.era)}">${escHtml(eraLabel)}</span>
                </div>
                <h3 class="card-name">${escHtml(actor.name)}</h3>
                <p class="card-kana">${escHtml(actor.kana)}</p>
              </div>
            </div>

            <div class="card-body">
              <div class="card-wave-row">
                ${buildWaveformSvg(actor)}
                <span class="card-agency" title="所属事務所">${escHtml(actor.agency)}</span>
              </div>

              <p class="card-summary">${escHtml(actor.bio)}</p>

              <ul class="card-roles">${topRoles}</ul>

              <div class="card-foot">
                <span class="voice-chip">${escHtml(actor.voiceTypes[0] || "")}</span>
                ${
                  pvCount > 0
                    ? `<span class="pv-badge">▶ 公式PV ${pvCount}作品</span>`
                    : `<span class="card-track-id">詳細を見る →</span>`
                }
              </div>
            </div>
          </button>
        `;
      })
      .join("");

    grid.innerHTML = html;
  }

  /* ---------- Render Official PV Works Theater ---------- */
  function getTheaterWorks() {
    const allWorks = Object.values(OFFICIAL_PVS).filter(
      (pv) => (WORK_CAST_MAP.get(pv.key) || []).length > 0
    );
    if (state.theaterGenre === "all") return allWorks;
    return allWorks.filter((pv) => pv.genre === state.theaterGenre);
  }

  function renderTheaterGenres() {
    const bar = document.getElementById("theater-genre-bar");
    if (!bar) return;
    const genres = ["すべて", "国民的・レジェンド", "バトル・アクション", "ファンタジー・ドラマ", "サスペンス・SF", "学園・青春・コメディ", "ゲーム"];
    bar.innerHTML = genres
      .map((g, idx) => {
        const val = idx === 0 ? "all" : g;
        const active = state.theaterGenre === val ? " is-active" : "";
        return `<button type="button" class="filter-pill${active}" data-theater-genre="${escHtml(val)}">${escHtml(g)}</button>`;
      })
      .join("");
  }

  function renderTheaterStage() {
    const viewport = document.getElementById("theater-viewport");
    const details = document.getElementById("theater-details");
    if (!viewport || !details) return;

    const pv = OFFICIAL_PVS[state.activeWorkKey] || Object.values(OFFICIAL_PVS)[0];
    if (!pv) return;

    const cast = WORK_CAST_MAP.get(pv.key) || [];

    if (state.theaterPlaying) {
      viewport.innerHTML = `
        <iframe
          src="${ytEmbedUrl(pv.videoId)}"
          title="${escHtml(pv.pvTitle)}（YouTube公式埋め込み）"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerpolicy="strict-origin-when-cross-origin"
          allowfullscreen
        ></iframe>
      `;
    } else {
      viewport.innerHTML = `
        <div class="pv-facade">
          <div class="pv-facade-top">
            <span class="pv-official-pill">公式チャンネル · ${escHtml(pv.channel)}</span>
            <span class="mono" style="font-size:0.74rem;opacity:0.75;">${escHtml(pv.year)}</span>
          </div>
          <div class="pv-facade-center">
            <h3 class="pv-facade-title">${escHtml(pv.title)}</h3>
            <p class="pv-facade-sub">${escHtml(pv.pvTitle)}</p>
            <button type="button" class="pv-play-btn" id="theater-play-btn">
              <span aria-hidden="true">▶</span>
              <span>公式PVを埋め込み再生</span>
            </button>
          </div>
          <div class="pv-facade-foot">
            <span>YouTube公式プレイヤー（Privacy-Enhanced Mode）</span>
            <span>収録キャスト ${cast.length}名</span>
          </div>
        </div>
      `;
      const playBtn = document.getElementById("theater-play-btn");
      if (playBtn) {
        playBtn.addEventListener("click", () => {
          state.theaterPlaying = true;
          renderTheaterStage();
        });
      }
    }

    const castHtml = cast
      .map(
        (c) => `
        <button type="button" class="cast-chip" data-open-actor="${escHtml(c.actorId)}">
          <span class="cast-chip-actor">${escHtml(c.actorName)}</span>
          <span class="cast-chip-role">${escHtml(c.role)}</span>
        </button>`
      )
      .join("");

    details.innerHTML = `
      <div class="theater-work-meta">
        <span class="meta-chip">${escHtml(pv.genre)}</span>
        <span class="meta-chip mono">${escHtml(pv.year)}</span>
        <span class="meta-chip">公式提供：${escHtml(pv.channel)}</span>
      </div>
      <p class="theater-work-summary">${escHtml(pv.summary)}</p>
      <p class="theater-cast-heading">この作品に出演する収録声優（クリックで詳細プロフィールへ）</p>
      <div class="theater-cast-list">${castHtml}</div>
      <p class="embed-legal-note">
        <span>※ 動画の著作権は各製作委員会・権利者に帰属します。公式が埋め込み公開している映像のみを再生しています。</span>
        <a href="${ytWatchUrl(pv.videoId)}" target="_blank" rel="noopener noreferrer">YouTube公式動画を開く ↗</a>
      </p>
    `;
  }

  function renderWorksList() {
    const listEl = document.getElementById("works-list");
    if (!listEl) return;

    const works = getTheaterWorks();
    if (!works.some((w) => w.key === state.activeWorkKey) && works.length > 0) {
      state.activeWorkKey = works[0].key;
      state.theaterPlaying = false;
    }

    listEl.innerHTML = works
      .map((pv) => {
        const cast = WORK_CAST_MAP.get(pv.key) || [];
        const isActive = pv.key === state.activeWorkKey;
        const names = cast.map((c) => c.actorName).join(" / ");
        return `
          <button
            type="button"
            class="work-list-btn${isActive ? " is-active" : ""}"
            data-work-key="${escHtml(pv.key)}"
            role="listitem"
            aria-pressed="${isActive}"
          >
            <span class="work-list-top">
              <span>${escHtml(pv.year)}</span>
              <span>出演 ${cast.length}名 · PV</span>
            </span>
            <span class="work-list-title">${escHtml(pv.title)}</span>
            <span class="work-list-cast-preview">${escHtml(names)}</span>
          </button>
        `;
      })
      .join("");
  }

  /* ---------- Render History Timeline ---------- */
  function renderHistory() {
    const wrap = document.getElementById("history-timeline");
    if (!wrap) return;
    wrap.innerHTML = HISTORY_ERAS.map((item) => {
      const actorBtns = item.actors
        .map((id) => ACTOR_BY_ID.get(id))
        .filter(Boolean)
        .map(
          (a) =>
            `<button type="button" class="mini-actor-btn" data-open-actor="${escHtml(a.id)}">${escHtml(a.name)}</button>`
        )
        .join("");

      return `
        <article class="timeline-card">
          <div class="timeline-period">${escHtml(item.period)}</div>
          <h3 class="timeline-title">${escHtml(item.title)}</h3>
          <p class="timeline-body">${escHtml(item.body)}</p>
          <div class="timeline-actors">${actorBtns}</div>
        </article>
      `;
    }).join("");
  }

  /* ---------- Actor Detail Modal ---------- */
  function renderModalBody(actor) {
    const body = document.getElementById("modal-body");
    if (!body) return;

    const [low, high] = actor.pitchRange || [30, 75];
    const awardsHtml = (actor.awards || [])
      .map((aw) => `<span class="award-pill">${escHtml(aw)}</span>`)
      .join("");

    const worksHtml = actor.works
      .map((w, idx) => {
        const pv = w.workKey ? OFFICIAL_PVS[w.workKey] : null;
        const isPlaying = state.activeModalPvIdx === idx;
        const actionBtn = pv
          ? `<button
              type="button"
              class="inline-pv-btn${isPlaying ? " is-playing" : ""}"
              data-modal-pv-idx="${idx}"
              aria-expanded="${isPlaying}"
            >${isPlaying ? "■ プレイヤーを閉じる" : "▶ 公式PVをここで再生"}</button>`
          : `<a
              href="${ytOfficialSearchUrl(w.title, actor.name)}"
              target="_blank"
              rel="noopener noreferrer"
              class="yt-search-link"
            >公式PVを検索 ↗</a>`;

        const playerHtml =
          pv && isPlaying
            ? `
            <div class="inline-player-wrap">
              <div class="inline-player-frame">
                <iframe
                  src="${ytEmbedUrl(pv.videoId)}"
                  title="${escHtml(pv.pvTitle)}（YouTube公式埋め込み）"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerpolicy="strict-origin-when-cross-origin"
                  allowfullscreen
                ></iframe>
              </div>
              <div class="inline-player-caption">
                <span>公式提供：${escHtml(pv.channel)} ／ ${escHtml(pv.pvTitle)}</span>
                <a href="${ytWatchUrl(pv.videoId)}" target="_blank" rel="noopener noreferrer">YouTubeで見る ↗</a>
              </div>
            </div>`
            : "";

        return `
          <div class="modal-work-item">
            <div class="modal-work-row">
              <div class="modal-work-main">
                <div class="modal-work-title-line">
                  <span class="modal-work-title">${escHtml(w.title)}</span>
                  <span class="modal-work-year">${escHtml(w.year)}</span>
                  <span class="modal-work-medium">${escHtml(w.medium)}</span>
                </div>
                <p class="modal-work-role">役名：<strong>${escHtml(w.role)}</strong></p>
                <p class="modal-work-note">${escHtml(w.note)}</p>
              </div>
              ${actionBtn}
            </div>
            ${playerHtml}
          </div>
        `;
      })
      .join("");

    const coStars = getCoStars(actor);
    const coStarsHtml =
      coStars.length > 0
        ? `
        <div>
          <h3 class="modal-section-title">
            <span>主な共演ネットワーク（本名鑑の収録声優）</span>
            <span class="modal-section-note">クリックでプロフィールへ移動</span>
          </h3>
          <div class="costars-grid">
            ${coStars
              .map(
                (cs) => `
                <button type="button" class="costar-btn" data-open-actor="${escHtml(cs.actorId)}">
                  <strong>${escHtml(cs.actorName)}</strong>
                  <span class="costar-work-badge">${escHtml(cs.works[0])}${cs.works.length > 1 ? ` ほか${cs.works.length}作` : ""}</span>
                </button>`
              )
              .join("")}
          </div>
        </div>`
        : "";

    body.innerHTML = `
      <div class="profile-facts">
        <div class="fact-cell">
          <span class="fact-label">所属事務所</span>
          <span class="fact-val">${escHtml(actor.agency)}</span>
        </div>
        <div class="fact-cell">
          <span class="fact-label">デビュー時期</span>
          <span class="fact-val">${escHtml(actor.debutLabel)}</span>
        </div>
        <div class="fact-cell">
          <span class="fact-label">出身地</span>
          <span class="fact-val">${escHtml(actor.birthplace)}</span>
        </div>
        <div class="fact-cell">
          <span class="fact-label">区分・声質</span>
          <span class="fact-val">${actor.gender === "female" ? "女性声優" : "男性声優"} · ${escHtml(actor.voiceTypes[0])}</span>
        </div>
      </div>

      <div class="voice-profile-box">
        <div class="voice-meter-row">
          <span>低音・重厚</span>
          <div class="voice-meter-track" aria-label="声域の傾向イメージ">
            <div class="voice-meter-band" style="left:${low}%;width:${Math.max(14, high - low)}%;"></div>
          </div>
          <span>高音・透明</span>
        </div>
        <p class="voice-bio">${escHtml(actor.bio)}</p>
        <div class="awards-list">${awardsHtml}</div>
      </div>

      <div>
        <h3 class="modal-section-title">
          <span>代表登場作品 ＆ 公式PV再生</span>
          <span class="modal-section-note">公式チャンネル埋め込み対応（著作権配慮）</span>
        </h3>
        <div class="modal-works-list">${worksHtml}</div>
      </div>

      ${coStarsHtml}

      <div class="modal-external-links">
        <a href="${wikiUrl(actor.name)}" target="_blank" rel="noopener noreferrer" class="yt-search-link">
          Wikipedia で詳細を見る ↗
        </a>
        <a href="${agencySearchUrl(actor.name, actor.agency)}" target="_blank" rel="noopener noreferrer" class="yt-search-link">
          所属事務所プロフィールを探す ↗
        </a>
        <a href="${ytOfficialSearchUrl(actor.name, "アニメ 公式PV")}" target="_blank" rel="noopener noreferrer" class="yt-search-link">
          YouTubeで出演作の公式PVを探す ↗
        </a>
      </div>
    `;
  }

  function openActorModal(actorId, pushHash) {
    const actor = ACTOR_BY_ID.get(actorId);
    const modal = document.getElementById("actor-modal");
    if (!actor || !modal) return;

    state.lastFocusedEl = document.activeElement;
    state.activeActorId = actorId;
    state.activeModalPvIdx = null;

    const sealEl = document.getElementById("modal-actor-seal");
    const trackEl = document.getElementById("modal-actor-track");
    const eraEl = document.getElementById("modal-actor-era");
    const nameEl = document.getElementById("modal-actor-name");
    const kanaEl = document.getElementById("modal-actor-kana");

    if (sealEl) {
      sealEl.className = `hanko-mark modal-hanko tone-${actor.tone}`;
      sealEl.textContent = actor.seal;
    }
    if (trackEl) trackEl.textContent = `${actor.track} · ${actor.gender === "female" ? "女性声優" : "男性声優"}`;
    if (eraEl) {
      eraEl.className = `era-tag era-${actor.era}`;
      eraEl.textContent = ERA_LABELS[actor.era] || "";
    }
    if (nameEl) nameEl.textContent = actor.name;
    if (kanaEl) kanaEl.textContent = `${actor.kana} · ${actor.romaji}`;

    renderModalBody(actor);

    modal.hidden = false;
    modal.classList.add("is-open");
    document.body.classList.add("modal-open");

    const body = document.getElementById("modal-body");
    if (body) body.scrollTop = 0;

    if (pushHash !== false && window.history && window.history.replaceState) {
      window.history.replaceState(null, "", `#actor/${actor.id}`);
    }

    const closeBtn = document.getElementById("modal-close-btn");
    if (closeBtn) closeBtn.focus();
  }

  function closeActorModal() {
    const modal = document.getElementById("actor-modal");
    if (!modal || modal.hidden) return;

    modal.classList.remove("is-open");
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    state.activeActorId = null;
    state.activeModalPvIdx = null;

    // Unmount embedded iframes immediately to stop playback
    const body = document.getElementById("modal-body");
    if (body) body.innerHTML = "";

    if (window.location.hash.startsWith("#actor/") && window.history && window.history.replaceState) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === "function") {
      state.lastFocusedEl.focus();
    }
  }

  /* ---------- Filter Reset & Sync ---------- */
  function resetAllFilters() {
    state.query = "";
    state.era = "all";
    state.gender = "all";
    state.voice = "all";
    state.pvOnly = false;
    state.sort = "featured";

    const searchInput = document.getElementById("search-input");
    const clearBtn = document.getElementById("search-clear-btn");
    const pvCheckbox = document.getElementById("pv-only-checkbox");
    const sortSelect = document.getElementById("sort-select");

    if (searchInput) searchInput.value = "";
    if (clearBtn) clearBtn.hidden = true;
    if (pvCheckbox) pvCheckbox.checked = false;
    if (sortSelect) sortSelect.value = "featured";

    document.querySelectorAll("#era-filter-group .filter-pill").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.era === "all");
    });
    document.querySelectorAll("#gender-filter-group .filter-pill").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.gender === "all");
    });
    document.querySelectorAll("#voice-filter-group .filter-pill").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.voice === "all");
    });

    renderDirectory();
  }

  /* ---------- Theme Toggle ---------- */
  function syncThemeIcons() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const moon = document.getElementById("theme-icon-moon");
    const sun = document.getElementById("theme-icon-sun");
    if (moon) moon.style.display = isDark ? "none" : "block";
    if (sun) sun.style.display = isDark ? "block" : "none";
  }

  function initThemeToggle() {
    syncThemeIcons();
    const btn = document.getElementById("theme-toggle-btn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      if (next === "dark") {
        document.documentElement.setAttribute("data-theme", "dark");
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
      try {
        window.localStorage.setItem("seiyuu_atlas_theme", next);
      } catch (_) {}
      syncThemeIcons();
    });
  }

  /* ---------- Wire Events ---------- */
  function bindEvents() {
    const searchInput = document.getElementById("search-input");
    const clearBtn = document.getElementById("search-clear-btn");
    const searchForm = document.getElementById("global-search-form");

    if (searchForm) {
      searchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const dir = document.getElementById("directory");
        if (dir) dir.scrollIntoView({ behavior: "smooth" });
      });
    }

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        state.query = searchInput.value;
        if (clearBtn) clearBtn.hidden = !state.query;
        renderDirectory();
      });
    }

    if (clearBtn && searchInput) {
      clearBtn.addEventListener("click", () => {
        searchInput.value = "";
        state.query = "";
        clearBtn.hidden = true;
        renderDirectory();
        searchInput.focus();
      });
    }

    document.querySelectorAll("[data-quick-query]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const q = btn.getAttribute("data-quick-query") || "";
        state.query = q;
        if (searchInput) searchInput.value = q;
        if (clearBtn) clearBtn.hidden = !q;
        renderDirectory();
        const dir = document.getElementById("directory");
        if (dir) dir.scrollIntoView({ behavior: "smooth" });
      });
    });

    const eraGroup = document.getElementById("era-filter-group");
    if (eraGroup) {
      eraGroup.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-era]");
        if (!btn) return;
        state.era = btn.dataset.era;
        eraGroup.querySelectorAll(".filter-pill").forEach((b) => b.classList.toggle("is-active", b === btn));
        renderDirectory();
      });
    }

    const genderGroup = document.getElementById("gender-filter-group");
    if (genderGroup) {
      genderGroup.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-gender]");
        if (!btn) return;
        state.gender = btn.dataset.gender;
        genderGroup.querySelectorAll(".filter-pill").forEach((b) => b.classList.toggle("is-active", b === btn));
        renderDirectory();
      });
    }

    const voiceGroup = document.getElementById("voice-filter-group");
    if (voiceGroup) {
      voiceGroup.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-voice]");
        if (!btn) return;
        state.voice = btn.dataset.voice;
        voiceGroup.querySelectorAll(".filter-pill").forEach((b) => b.classList.toggle("is-active", b === btn));
        renderDirectory();
      });
    }

    const pvCheck = document.getElementById("pv-only-checkbox");
    if (pvCheck) {
      pvCheck.addEventListener("change", () => {
        state.pvOnly = pvCheck.checked;
        renderDirectory();
      });
    }

    const sortSelect = document.getElementById("sort-select");
    if (sortSelect) {
      sortSelect.addEventListener("change", () => {
        state.sort = sortSelect.value;
        renderDirectory();
      });
    }

    const resetBtn = document.getElementById("reset-filters-btn");
    if (resetBtn) {
      resetBtn.addEventListener("click", resetAllFilters);
    }

    // Directory card clicks
    const grid = document.getElementById("seiyuu-grid");
    if (grid) {
      grid.addEventListener("click", (e) => {
        const card = e.target.closest("[data-actor-id]");
        if (card) openActorModal(card.dataset.actorId);
      });
    }

    // Theater genre filter
    const genreBar = document.getElementById("theater-genre-bar");
    if (genreBar) {
      genreBar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-theater-genre]");
        if (!btn) return;
        state.theaterGenre = btn.dataset.theaterGenre;
        state.theaterPlaying = false;
        renderTheaterGenres();
        renderWorksList();
        renderTheaterStage();
      });
    }

    // Works list selection
    const worksList = document.getElementById("works-list");
    if (worksList) {
      worksList.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-work-key]");
        if (!btn) return;
        state.activeWorkKey = btn.dataset.workKey;
        state.theaterPlaying = false;
        renderWorksList();
        renderTheaterStage();
      });
    }

    // Global delegated clicks for opening actor profile from theater/timeline/modal co-stars
    document.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-open-actor]");
      if (openBtn) {
        openActorModal(openBtn.dataset.openActor);
        return;
      }

      const pvBtn = e.target.closest("[data-modal-pv-idx]");
      if (pvBtn && state.activeActorId) {
        const idx = Number(pvBtn.dataset.modalPvIdx);
        state.activeModalPvIdx = state.activeModalPvIdx === idx ? null : idx;
        const actor = ACTOR_BY_ID.get(state.activeActorId);
        if (actor) renderModalBody(actor);
      }
    });

    // Modal close interactions
    const modal = document.getElementById("actor-modal");
    const closeBtn = document.getElementById("modal-close-btn");
    if (closeBtn) closeBtn.addEventListener("click", closeActorModal);
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeActorModal();
      });
    }

    // Keyboard shortcuts: "/" to focus search, "Escape" to close modal
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.activeActorId) {
        closeActorModal();
        return;
      }
      if (
        e.key === "/" &&
        !state.activeActorId &&
        document.activeElement &&
        !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)
      ) {
        e.preventDefault();
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
      }
    });

    // Hash deep-link support
    window.addEventListener("hashchange", syncFromHash);
  }

  function syncFromHash() {
    const hash = window.location.hash || "";
    if (hash.startsWith("#actor/")) {
      const id = decodeURIComponent(hash.slice("#actor/".length));
      if (ACTOR_BY_ID.has(id) && state.activeActorId !== id) {
        openActorModal(id, false);
      }
    }
  }

  function updateHeroCounters() {
    const actorCountEl = document.getElementById("stat-actor-count");
    const roleCountEl = document.getElementById("stat-role-count");
    const pvCountEl = document.getElementById("stat-pv-count");

    const totalRoles = SEIYUU_LIST.reduce((sum, a) => sum + a.works.length, 0);
    const activePvCount = Object.values(OFFICIAL_PVS).filter(
      (pv) => (WORK_CAST_MAP.get(pv.key) || []).length > 0
    ).length;

    if (actorCountEl) actorCountEl.textContent = String(SEIYUU_LIST.length);
    if (roleCountEl) roleCountEl.textContent = String(totalRoles);
    if (pvCountEl) pvCountEl.textContent = String(activePvCount);
  }

  /* ---------- Bootstrap ---------- */
  function init() {
    initThemeToggle();
    updateHeroCounters();
    renderDirectory();
    renderTheaterGenres();
    renderWorksList();
    renderTheaterStage();
    renderHistory();
    bindEvents();
    syncFromHash();

    if (typeof window.initSeiyuuVisitorCounter === "function") {
      window.initSeiyuuVisitorCounter();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
