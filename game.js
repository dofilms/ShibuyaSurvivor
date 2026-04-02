(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  // Crisp pixel look
  ctx.imageSmoothingEnabled = false;

  const ui = {
    lives: document.getElementById("lives"),
    level: document.getElementById("level"),
    score: document.getElementById("score"),
    time: document.getElementById("time"),
    restart: document.getElementById("restart"),
  };

  // Grid setup (same as before)
  const COLS = 15;
  const ROWS = 20;
  const TILE = 32;
  const W = COLS * TILE; // 480
  const H = ROWS * TILE; // 640
  canvas.width = W;
  canvas.height = H;

  const START_LIVES = 3;
  const MOVE_COOLDOWN_MS = 90;
  const SWIPE_THRESHOLD_PX = 18;
  const MAX_LEVEL = 6;

  // ===== RUSH HOUR SETTINGS =====
  const RUSH_MIN_SEC = 30;      // happens about every 30–40 sec
  const RUSH_MAX_SEC = 40;
  const RUSH_DURATION_SEC = 10;  // rush lasts 10 sec

  function randRange(min, max) {
     return min + Math.random() * (max - min);
  }



  // Simple fallback colors (used only if images missing)
  const FALLBACK = {
    bg: "#070a12",
    road: "#0b1022",
    stripe: "rgba(255,255,255,0.09)",
    sidewalk: "#0f1a2d",
    neon: "rgba(100,214,255,0.18)",
    player: "#64d6ff",
    outline: "rgba(255,255,255,0.25)",
    text: "rgba(232,238,252,0.85)",
    ped1: "#ff6b6b",
    ped2: "#ffd166",
  };

  /** =========================
   *  ASSETS
   *  ========================= */
  const ASSET_PATH = "assets/";

  // Each key maps to a filename in assets/
  const assetFiles = {
    bg: "bg_shibuya.png",
    ufoFront: "ufo_front.png",
    ufoBack: "ufo_back.png",
    failSign: "fail_sign.png",
    redLight: "red_light.png",
    greenLight: "green_light.png",
    rushHour: "rushhour.png",


    businesswoman: "businesswoman.png",
    businessman: "businessman.png",
    studentMale: "student_male.png",
    elderly: "elderly_bald_beard.png",
    girlRun: "girl_run.png",
    boyRun: "boy_run.png",

    touristWhiteF: "tourist_white_f.png",
    touristBlackF: "tourist_black_f.png",
    touristLatinF: "tourist_latin_f.png",
    touristArabicF: "tourist_arabic_f.png",

    wheelchairMan: "wheelchair_man.png",
    wheelchairWoman: "wheelchair_woman.png",
    crutchesMan: "crutches_man.png",
    crutchesWoman: "crutches_woman.png",
  };

  // Image store
  const images = {};
  const imageReady = {}; // key -> boolean

  function loadImage(key, filename) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        images[key] = img;
        imageReady[key] = true;
        resolve(true);
      };
      img.onerror = () => {
        imageReady[key] = false;
        resolve(false);
      };
      img.src = ASSET_PATH + filename;
    });
  }

  async function loadAllAssets() {
    const entries = Object.entries(assetFiles);
    await Promise.all(entries.map(([k, f]) => loadImage(k, f)));
  }

  /** =========================
   *  OBSTACLE "TYPES"
   *  ========================= */
  // speedMul: slower = smaller number
  const OB_TYPES = [
     // Business people (very common)
     { key: "businessman", speedMul: 1.0 },
     { key: "businessman", speedMul: 1.0 },
     { key: "businessman", speedMul: 1.0 },
     { key: "businesswoman", speedMul: 1.0 },
     { key: "businesswoman", speedMul: 1.0 },
     { key: "businesswoman", speedMul: 1.0 },

     // Others (normal)
     { key: "studentMale", speedMul: 1.05 },
     { key: "elderly", speedMul: 0.6 },
     { key: "girlRun", speedMul: 1.35 },
     { key: "boyRun", speedMul: 1.35 },

     { key: "touristWhiteF", speedMul: 0.95 },
     { key: "touristBlackF", speedMul: 0.95 },
     { key: "touristLatinF", speedMul: 0.95 },
     { key: "touristArabicF", speedMul: 0.95 },

     // Accessibility characters (rare)
     { key: "wheelchairMan", speedMul: 0.75 },
     { key: "wheelchairWoman", speedMul: 0.75 },
     { key: "crutchesMan", speedMul: 0.55 },
     { key: "crutchesWoman", speedMul: 0.55 },
  ];


  function pickRandomType() {
    return OB_TYPES[Math.floor(Math.random() * OB_TYPES.length)];
  }

  /** =========================
   *  GAME STATE
   *  ========================= */
  let state;

  function syncUI() {
    ui.lives.textContent = String(state.lives);
    ui.level.textContent = String(state.level);
    ui.score.textContent = String(state.score);
    if (ui.time) ui.time.textContent = String(Math.ceil(state.timeLeftSec));
  }

  function resetPlayer() {
    state.player.x = Math.floor(COLS / 2);
    state.player.y = ROWS - 1;
    state.player.facing = "up"; // default
  }

  function loseLife() {
    state.lives -= 1;
    syncUI();
    if (state.lives <= 0) state.isGameOver = true;
    else resetPlayer();
  }

  function levelUp() {
     // If player just cleared the final level, show congratulations
     if (state.level >= MAX_LEVEL) {
       state.hasWon = true;
       state.isGameOver = true;   // stop the game loop
       return;
     }

     state.level += 1;
     state.score += 100;
     state.isWinFlash = 220;
     state.lanes = makeLanes(state.level);
     resetPlayer();

     state.timeLimitSec = levelTimeLimitSeconds(state.level);
     state.timeLeftSec = state.timeLimitSec;
     state.phase = "signal_red";
     state.phaseMs = 0;

     // Reset Rush Hour per level
     state.rush.active = false;
     state.rush.timeLeftSec = 0;
     state.rush.nextInSec = randRange(RUSH_MIN_SEC, RUSH_MAX_SEC);

     syncUI();
  }


  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  // Level time: level 1 = 60s, then -10s each level (min 10s so it doesn't go negative)
  function levelTimeLimitSeconds(level) {
    return clamp(60 - (level - 1) * 10, 10, 60);
  }


  function newGame() {
    state = {
      level: 1,
      score: 0,
      lives: START_LIVES,
      isGameOver: false,
      hasWon: false,
      isWinFlash: 0,
      lastMoveAt: 0,
      lanes: makeLanes(1),
      player: { x: Math.floor(COLS / 2), y: ROWS - 1, facing: "up" },

      timeLimitSec: levelTimeLimitSeconds(1),
      timeLeftSec: levelTimeLimitSeconds(1),

      rush: {
         active: false,
         timeLeftSec: 0,
         nextInSec: randRange(RUSH_MIN_SEC, RUSH_MAX_SEC),
      },

      rushAnnounceSec: 0,

      // "signal" phase at start of each level
      phase: "signal_red",     // signal_red -> signal_green -> playing
      phaseMs: 0,              // elapsed ms in current phase

    };
    syncUI();
  }

  /** =========================
   *  LANES
   *  ========================= */
  function makeLanes(level) {
    const laneRows = [];
    for (let r = 2; r <= ROWS - 3; r++) laneRows.push(r);

    const laneCount = Math.min(8 + (level - 1), laneRows.length);
    const chosen = laneRows
      .sort(() => Math.random() - 0.5)
      .slice(0, laneCount)
      .sort((a, b) => a - b);

    return chosen.map((row, i) => {
      const dir = i % 2 === 0 ? 1 : -1;
      const baseSpeed = 70 + level * 12;
      const speed = baseSpeed + i * 7;

      const obstacles = [];
      const count = 3 + Math.floor(level / 2);

      for (let k = 0; k < count; k++) {
        const type = pickRandomType();

        // width in tiles (keep collision reasonable)
        // Wheelchairs are wider.
        const isWheel = type.key.includes("wheelchair");
        const isCrutch = type.key.includes("crutches");
        const wTiles = isWheel ? 2 : (Math.random() < 0.35 ? 2 : 1);

        obstacles.push({
          x: Math.random() * W,
          w: wTiles * TILE,
          h: TILE * 0.9,
          typeKey: type.key,
          speedMul: type.speedMul,
          // tiny per-obstacle bob seed for life
          bobSeed: Math.random() * Math.PI * 2,
        });
      }

      return { row, dir, speed, obstacles };
    });
  }

  function startRushHour() {
     state.rushAnnounceSec = 2.0; // show pop/blink for 2 seconds

     state.rush.active = true;
     state.rush.timeLeftSec = RUSH_DURATION_SEC;

     // Add extra business people temporarily
     for (const lane of state.lanes) {
         const extraCount = Math.max(1, Math.floor(lane.obstacles.length)); // roughly doubles

         for (let i = 0; i < extraCount; i++) {
          const isBusinessman = Math.random() < 0.5;
          lane.obstacles.push({
             x: Math.random() * W,
             w: TILE,               // 1 tile wide
             h: TILE * 0.9,
             typeKey: isBusinessman ? "businessman" : "businesswoman",
             speedMul: 1.0,
             bobSeed: Math.random() * Math.PI * 2,
             isRush: true,          // mark so we can remove later
          });
         }
     }

     // Schedule next rush
     state.rush.nextInSec = randRange(RUSH_MIN_SEC, RUSH_MAX_SEC);
  }

  function endRushHour() {
     state.rush.active = false;
     state.rush.timeLeftSec = 0;

     // Remove only the rush obstacles we added
     for (const lane of state.lanes) {
         lane.obstacles = lane.obstacles.filter(ob => !ob.isRush);
     }
  }

  /** =========================
   *  MOVEMENT
   *  ========================= */
  function canMoveNow() {
    const now = performance.now();
    if (now - state.lastMoveAt < MOVE_COOLDOWN_MS) return false;
    state.lastMoveAt = now;
    return true;
  }

  function movePlayer(dir) {
    if (state.isGameOver) return;
    if (state.phase !== "playing") return;
    if (!canMoveNow()) return;

    let { x, y } = state.player;
    if (dir === "up") y -= 1;
    if (dir === "down") y += 1;
    if (dir === "left") x -= 1;
    if (dir === "right") x += 1;

    x = Math.max(0, Math.min(COLS - 1, x));
    y = Math.max(0, Math.min(ROWS - 1, y));

    state.player.x = x;
    state.player.y = y;

    if (dir === "up") state.player.facing = "up";
    if (dir === "down") state.player.facing = "down";

    if (y === 0) levelUp();
  }

  /** =========================
   *  INPUT
   *  ========================= */
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (key === "arrowup" || key === "w") movePlayer("up");
    else if (key === "arrowdown" || key === "s") movePlayer("down");
    else if (key === "arrowleft" || key === "a") movePlayer("left");
    else if (key === "arrowright" || key === "d") movePlayer("right");
    else if (key === "r") newGame();
  });

  document.querySelectorAll(".dpad .d").forEach((btn) => {
    btn.addEventListener("click", () => movePlayer(btn.dataset.dir));
  });

  let swipeStart = null;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    swipeStart = { x: e.clientX, y: e.clientY };
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;

    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (Math.max(adx, ady) < SWIPE_THRESHOLD_PX) return;

    if (adx > ady) movePlayer(dx > 0 ? "right" : "left");
    else movePlayer(dy > 0 ? "down" : "up");
  });

  ui.restart.addEventListener("click", () => newGame());

  /** =========================
   *  COLLISION
   *  ========================= */
  function playerRectPx() {
    const px = state.player.x * TILE;
    const py = state.player.y * TILE;

    // keep smaller than tile for nicer feel
    return { x: px + 6, y: py + 8, w: TILE - 12, h: TILE - 14 };
  }

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function checkCollisions() {
    const pr = playerRectPx();
    for (const lane of state.lanes) {
      if (lane.row !== state.player.y) continue;

      for (const ob of lane.obstacles) {
        const r = {
          x: ob.x,
          y: lane.row * TILE + (TILE - ob.h) / 2,
          w: ob.w,
          h: ob.h,
        };
        if (rectsOverlap(pr, r)) {
          loseLife();
          return;
        }
      }
    }
  }

  /** =========================
   *  UPDATE / DRAW
   *  ========================= */
  let lastT = performance.now();

  function update(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000);
    if (state.rushAnnounceSec > 0) {
      state.rushAnnounceSec = Math.max(0, state.rushAnnounceSec - dt);
    }

    lastT = t;
    // ----- Phase control (signal & timer) -----
    state.phaseMs += dt * 1000;

    if (state.phase === "signal_red") {
    // show red for 1.0 sec
      if (state.phaseMs >= 1000) {
       state.phase = "signal_green";
       state.phaseMs = 0;
      }
    } else if (state.phase === "signal_green") {
    // show green for 0.6 sec
      if (state.phaseMs >= 600) {
       state.phase = "playing";
       state.phaseMs = 0;
      }
    } else if (state.phase === "playing") {
    // timer counts down only during gameplay
      state.timeLeftSec -= dt;
      if (state.timeLeftSec <= 0) {
       state.timeLeftSec = 0;
       state.isGameOver = true; // time up = fail
      }
    }

    // Update HUD text (time)
    syncUI();


    if (!state.isGameOver && state.phase === "playing") {

        // ===== RUSH HOUR TIMER =====
        if (state.rush.active) {
         state.rush.timeLeftSec -= dt;
         if (state.rush.timeLeftSec <= 0) {
            endRushHour();
         }
        } else {
         state.rush.nextInSec -= dt;
         if (state.rush.nextInSec <= 0) {
            startRushHour();
         }
        }

      for (const lane of state.lanes) {
        for (const ob of lane.obstacles) {
          const v = lane.speed * ob.speedMul;
          ob.x += lane.dir * v * dt;

          if (lane.dir === 1 && ob.x > W + TILE) ob.x = -ob.w - TILE;
          if (lane.dir === -1 && ob.x < -ob.w - TILE) ob.x = W + TILE;
        }
      }
      checkCollisions();
    }


    if (state.isWinFlash > 0) state.isWinFlash = Math.max(0, state.isWinFlash - dt * 1000);

    draw(t);
    requestAnimationFrame(update);
  }

  function drawFallbackRoad() {
    ctx.fillStyle = FALLBACK.bg;
    ctx.fillRect(0, 0, W, H);

    // Sidewalk rows
    ctx.fillStyle = FALLBACK.sidewalk;
    ctx.fillRect(0, 0, W, TILE);
    ctx.fillRect(0, (ROWS - 1) * TILE, W, TILE);

    // Road
    for (let r = 1; r < ROWS - 1; r++) {
      ctx.fillStyle = FALLBACK.road;
      ctx.fillRect(0, r * TILE, W, TILE);
    }

    // Stripes
    for (let r = 1; r < ROWS - 1; r++) {
      if (r % 2 === 0) {
        ctx.fillStyle = FALLBACK.stripe;
        for (let c = 0; c < COLS; c += 2) {
          ctx.fillRect(c * TILE, r * TILE + TILE * 0.2, TILE, TILE * 0.6);
        }
      }
    }

    // Neon tint
    ctx.fillStyle = FALLBACK.neon;
    ctx.fillRect(0, 0, W, TILE * 1.2);
  }

  function drawBackground() {
    if (imageReady.bg) {
      // scale bg to canvas
      ctx.drawImage(images.bg, 0, 0, W, H);
    } else {
      drawFallbackRoad();
    }
  }

  function drawObstacleSprite(ob, laneRow, timeMs) {
    const yBase = laneRow * TILE + (TILE - ob.h) / 2;

    // tiny bob for life (optional)
    const bob = Math.sin(timeMs / 180 + ob.bobSeed) * 1.2;
    const y = yBase + bob;

    const key = ob.typeKey;
    if (imageReady[key]) {
      // draw sprite centered in collision box
      const img = images[key];
      const SCALE = 1.35;                 // ← adjust this (1.2 ~ 1.6 feels good)
      const drawH = TILE * SCALE;
      const drawW = Math.min(ob.w * SCALE, TILE * 2.4); // wide chars still okay

      // center the sprite over the obstacle hitbox
      const dx = ob.x + (ob.w - drawW) / 2;
      const dy = laneRow * TILE + (TILE - drawH) / 2 + bob;

      ctx.drawImage(img, dx, dy, drawW, drawH);

    } else {
      // fallback rectangles if missing image
      ctx.fillStyle = Math.random() < 0.5 ? FALLBACK.ped1 : FALLBACK.ped2;
      ctx.fillRect(ob.x, y, ob.w, ob.h);
    }
  }

  function drawPlayer(timeMs) {
    const pr = playerRectPx();

    // hover bob
    const hover = Math.sin(timeMs / 160) * 2;

    const useFront = state.player.facing === "up";
    const imgKey = useFront ? "ufo_front.png" : "ufo_back.png"; // (unused)
    const img = useFront ? images.ufoFront : images.ufoBack;
    const ready = useFront ? imageReady.ufoFront : imageReady.ufoBack;

    if (ready) {
      // draw slightly bigger than hitbox for nicer feel
      const SCALE = 1.45;                 // ← adjust
      const drawW = TILE * SCALE;
      const drawH = TILE * SCALE;

      // center on the tile (so scaling doesn't push it off)
      const cx = state.player.x * TILE + TILE / 2;
      const cy = state.player.y * TILE + TILE / 2 + hover;

      const dx = cx - drawW / 2;
      const dy = cy - drawH / 2;

      ctx.drawImage(img, dx, dy, drawW, drawH);

    } else {
      // fallback square
      ctx.fillStyle = FALLBACK.player;
      ctx.fillRect(pr.x, pr.y + hover, pr.w, pr.h);
      ctx.strokeStyle = FALLBACK.outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(pr.x + 1, pr.y + 1 + hover, pr.w - 2, pr.h - 2);
    }
  }

  function draw(t) {
    drawBackground();

    // Obstacles
    for (const lane of state.lanes) {
      for (const ob of lane.obstacles) {
        drawObstacleSprite(ob, lane.row, t);
      }
    }

    // Player
    drawPlayer(t);

    // ===== RUSH HOUR POP / BLINK =====
    if (state.rushAnnounceSec > 0 && imageReady.rushHour) {
     // Blink: on/off 6 times per second
     const blinkOn = Math.floor(t / 160) % 2 === 0;
     if (blinkOn) {
         // Big: ~70% of the screen
         const drawW = W * 0.7;
         const drawH = H * 0.7;

         const dx = W / 2 - drawW / 2;
         const dy = H / 2 - drawH / 2;

         ctx.imageSmoothingEnabled = false;
         ctx.drawImage(images.rushHour, dx, dy, drawW, drawH);
     }
    }


    // ----- Traffic light overlay (center) -----
    if (!state.isGameOver && (state.phase === "signal_red" || state.phase === "signal_green")) {
      const key = state.phase === "signal_red" ? "redLight" : "greenLight";

      const drawW = W * 0.7;   // 70% of screen width
      const drawH = H * 0.7;   // 70% of screen height


      const dx = W / 2 - drawW / 2;
      const dy = H / 2 - drawH / 2;

      if (imageReady[key]) {
        ctx.imageSmoothingEnabled = false; // keep pixel crisp
        ctx.drawImage(images[key], dx, dy, drawW, drawH);
      }
    }


    // Win flash
    if (state.isWinFlash > 0) {
      ctx.fillStyle = "rgba(100,214,255,0.18)";
      ctx.fillRect(0, 0, W, H);
    }

    // Game over overlay
    if (state.isGameOver) {

        if (state.hasWon) {
         ctx.fillStyle = "rgba(0,0,0,0.7)";
         ctx.fillRect(0, 0, W, H);

         ctx.fillStyle = "#ffffff";
         ctx.textAlign = "center";

         ctx.font = "bold 32px system-ui";
         ctx.fillText("Congratulations!", W / 2, H / 2 - 20);

         ctx.font = "bold 20px system-ui";
         ctx.fillText("You are ready for Tokyo", W / 2, H / 2 + 20);

         ctx.font = "14px system-ui";
         ctx.fillText("Press Restart to play again", W / 2, H / 2 + 60);

         return; // stop drawing the normal game over screen
        }

     ctx.fillStyle = "rgba(0,0,0,0.55)";
     ctx.fillRect(0, 0, W, H);

    // Pop fail sign in the middle
    if (imageReady.failSign) {
     const img = images.failSign;

     const scale = 3.0; // make it big; tweak 2.2 ~ 3.5
     const drawW = 32 * scale;
     const drawH = 32 * scale;

     const dx = W / 2 - drawW / 2;
     const dy = H / 2 - drawH / 2 - 20; // slightly above center

     ctx.imageSmoothingEnabled = false; // keep pixel-crisp
     ctx.drawImage(img, dx, dy, drawW, drawH);
    } else {
     // fallback text if image missing
     ctx.fillStyle = FALLBACK.text;
     ctx.font = "bold 34px system-ui";
     ctx.textAlign = "center";
     ctx.fillText("!!", W / 2, H / 2 - 12);
    }

     // Restart hint
     ctx.fillStyle = FALLBACK.text;
     ctx.font = "14px system-ui";
     ctx.textAlign = "center";
     ctx.fillText("Press R or tap Restart", W / 2, H / 2 + 70);
    }
  }

  /** =========================
   *  BOOT
   *  ========================= */
  (async function boot() {
    await loadAllAssets();
    newGame();
    requestAnimationFrame(update);
  })();
})();
