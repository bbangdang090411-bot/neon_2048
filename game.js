(() => {
  "use strict";

  const SIZE = 4;
  const MOVE_MS = 82;
  const canvas = document.getElementById("gameCanvas");
  const boardWrap = document.getElementById("boardWrap");
  const overlay = document.getElementById("overlay");
  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const errorEl = document.getElementById("webglError");

  let board;
  let score;
  let locked = false;
  let tileId = 0;
  let best = Number(localStorage.getItem("neon2048-best") || 0);
  bestEl.textContent = best;

  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    depth: true,
    powerPreference: "high-performance"
  });

  if (!gl) {
    errorEl.classList.add("show");
    return;
  }

  const vertexSource = `#version 300 es
    precision highp float;
    in vec3 aPosition;
    in vec3 aNormal;
    in vec2 aUv;
    uniform mat4 uModel;
    uniform mat4 uViewProjection;
    uniform vec4 uUvRect;
    out vec2 vUv;
    out vec3 vNormal;
    out vec3 vWorld;
    void main() {
      vec4 world = uModel * vec4(aPosition, 1.0);
      gl_Position = uViewProjection * world;
      vWorld = world.xyz;
      vNormal = mat3(uModel) * aNormal;
      vUv = uUvRect.xy + aUv * uUvRect.zw;
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    uniform sampler2D uTexture;
    uniform vec3 uTint;
    uniform float uGlow;
    uniform float uAlpha;
    in vec2 vUv;
    in vec3 vNormal;
    in vec3 vWorld;
    out vec4 outColor;
    void main() {
      vec4 texel = texture(uTexture, vUv);
      if (texel.a < 0.04) discard;
      vec3 normal = normalize(vNormal);
      vec3 lightDir = normalize(vec3(-0.5, 1.0, 0.75));
      float diffuse = max(dot(normal, lightDir), 0.0);
      float rim = pow(1.0 - max(normal.y, 0.0), 2.0);
      float pulse = 0.94 + 0.06 * sin(vWorld.x * 2.0 + vWorld.z * 2.0);
      vec3 lit = texel.rgb * uTint * (0.48 + diffuse * 0.62) * pulse;
      lit += uTint * (uGlow * 0.22 + rim * uGlow * 0.18);
      outColor = vec4(lit, texel.a * uAlpha);
    }`;

  const program = createProgram(vertexSource, fragmentSource);
  const locations = {
    position: gl.getAttribLocation(program, "aPosition"),
    normal: gl.getAttribLocation(program, "aNormal"),
    uv: gl.getAttribLocation(program, "aUv"),
    model: gl.getUniformLocation(program, "uModel"),
    viewProjection: gl.getUniformLocation(program, "uViewProjection"),
    uvRect: gl.getUniformLocation(program, "uUvRect"),
    texture: gl.getUniformLocation(program, "uTexture"),
    tint: gl.getUniformLocation(program, "uTint"),
    glow: gl.getUniformLocation(program, "uGlow"),
    alpha: gl.getUniformLocation(program, "uAlpha")
  };

  const cube = createCubeGeometry();
  const quad = createQuadGeometry();
  const textures = {
    tile: loadTexture("./assets/tile-sprites.png"),
    cell: loadTexture("./assets/cell.png"),
    board: loadTexture("./assets/board-panel.png"),
    numbers: createNumberTexture()
  };

  const visualTiles = new Map();
  const viewProjection = new Float32Array(16);
  const model = new Float32Array(16);
  let lastFrame = performance.now();

  gl.useProgram(program);
  gl.uniform1i(locations.texture, 0);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  function createShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  function createProgram(vs, fs) {
    const result = gl.createProgram();
    gl.attachShader(result, createShader(gl.VERTEX_SHADER, vs));
    gl.attachShader(result, createShader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(result));
    }
    return result;
  }

  function uploadGeometry(vertices, indices) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    const stride = 8 * 4;
    gl.enableVertexAttribArray(locations.position);
    gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locations.normal);
    gl.vertexAttribPointer(locations.normal, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(locations.uv);
    gl.vertexAttribPointer(locations.uv, 2, gl.FLOAT, false, stride, 6 * 4);
    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: indices.length };
  }

  function createCubeGeometry() {
    const v = [];
    const i = [];
    const faces = [
      [[-1, 1,-1],[ 1, 1,-1],[ 1, 1, 1],[-1, 1, 1],[0, 1, 0]],
      [[-1,-1, 1],[ 1,-1, 1],[ 1,-1,-1],[-1,-1,-1],[0,-1, 0]],
      [[-1,-1, 1],[-1, 1, 1],[ 1, 1, 1],[ 1,-1, 1],[0, 0, 1]],
      [[ 1,-1,-1],[ 1, 1,-1],[-1, 1,-1],[-1,-1,-1],[0, 0,-1]],
      [[ 1,-1, 1],[ 1, 1, 1],[ 1, 1,-1],[ 1,-1,-1],[1, 0, 0]],
      [[-1,-1,-1],[-1, 1,-1],[-1, 1, 1],[-1,-1, 1],[-1,0, 0]]
    ];
    const uvs = [[0,0],[1,0],[1,1],[0,1]];
    faces.forEach((face, faceIndex) => {
      const base = v.length / 8;
      for (let n = 0; n < 4; n++) v.push(...face[n], ...face[4], ...uvs[n]);
      i.push(base,base+1,base+2, base,base+2,base+3);
    });
    return uploadGeometry(v, i);
  }

  function createQuadGeometry() {
    return uploadGeometry([
      -1,0,-1, 0,1,0, 0,0,
       1,0,-1, 0,1,0, 1,0,
       1,0, 1, 0,1,0, 1,1,
      -1,0, 1, 0,1,0, 0,1
    ], [0,1,2, 0,2,3]);
  }

  function loadTexture(src) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));
    setPixelTextureParams();
    const image = new Image();
    image.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      setPixelTextureParams();
    };
    image.src = src;
    return texture;
  }

  function createNumberTexture() {
    const labels = ["2","4","8","16","32","64","128","256","512","1024","2048","4096+"];
    const atlas = document.createElement("canvas");
    atlas.width = 1536;
    atlas.height = 128;
    const ctx = atlas.getContext("2d");
    ctx.clearRect(0, 0, atlas.width, atlas.height);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 58px 'Courier New', monospace";
    labels.forEach((label, n) => {
      const x = n * 128 + 64;
      const color = n >= 10 ? "#dffcff" : n >= 7 ? "#251b00" : "#ffffff";
      ctx.lineWidth = 10;
      ctx.strokeStyle = n >= 7 ? "rgba(255,255,255,.5)" : "rgba(20,5,38,.72)";
      ctx.strokeText(label, x, 67);
      ctx.fillStyle = color;
      ctx.fillText(label, x, 67);
    });
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    setPixelTextureParams();
    return texture;
  }

  function setPixelTextureParams() {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  function perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
    return out;
  }

  function lookAt(out, eye, center, up) {
    let zx = eye[0]-center[0], zy = eye[1]-center[1], zz = eye[2]-center[2];
    let len = Math.hypot(zx,zy,zz); zx/=len; zy/=len; zz/=len;
    let xx = up[1]*zz-up[2]*zy, xy = up[2]*zx-up[0]*zz, xz = up[0]*zy-up[1]*zx;
    len = Math.hypot(xx,xy,xz); xx/=len; xy/=len; xz/=len;
    const yx = zy*xz-zz*xy, yy = zz*xx-zx*xz, yz = zx*xy-zy*xx;
    out.set([xx,yx,zx,0, xy,yy,zy,0, xz,yz,zz,0,
      -(xx*eye[0]+xy*eye[1]+xz*eye[2]),
      -(yx*eye[0]+yy*eye[1]+yz*eye[2]),
      -(zx*eye[0]+zy*eye[1]+zz*eye[2]),1]);
    return out;
  }

  function multiply(out, a, b) {
    const result = new Float32Array(16);
    for (let col=0; col<4; col++) for (let row=0; row<4; row++) {
      result[col*4+row] =
        a[row] * b[col*4] + a[4+row] * b[col*4+1] +
        a[8+row] * b[col*4+2] + a[12+row] * b[col*4+3];
    }
    out.set(result);
    return out;
  }

  function composeModel(out, x, y, z, sx, sy, sz, rotationY = 0) {
    const c = Math.cos(rotationY), s = Math.sin(rotationY);
    out.set([
      c*sx,0,-s*sx,0, 0,sy,0,0, s*sz,0,c*sz,0, x,y,z,1
    ]);
    return out;
  }

  function updateCamera() {
    const projection = new Float32Array(16);
    const view = new Float32Array(16);
    const yaw = .52;
    const distance = 6.9;
    const height = 11.4;
    const eye = [
      Math.sin(yaw) * distance,
      height,
      Math.cos(yaw) * distance
    ];
    const target = [
      0,
      .02,
      0
    ];
    perspective(projection, Math.PI / 5.25, canvas.width / canvas.height, 0.1, 50);
    lookAt(view, eye, target, [0,1,0]);
    multiply(viewProjection, projection, view);
  }

  function drawMesh(geometry, texture, uvRect, tint, glow, alpha = 1) {
    gl.bindVertexArray(geometry.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniformMatrix4fv(locations.model, false, model);
    gl.uniform4fv(locations.uvRect, uvRect);
    gl.uniform3fv(locations.tint, tint);
    gl.uniform1f(locations.glow, glow);
    gl.uniform1f(locations.alpha, alpha);
    gl.drawElements(gl.TRIANGLES, geometry.count, gl.UNSIGNED_SHORT, 0);
  }

  function gridPosition(x, y) {
    return [(x - 1.5) * 1.12, (y - 1.5) * 1.12];
  }

  function tileSprite(value) {
    let index = Math.log2(value) - 1;
    if (!Number.isFinite(index) || index < 0) index = 0;
    index = Math.min(11, Math.floor(index));
    const col = index % 6;
    const row = Math.floor(index / 6);
    return [col / 6, row === 0 ? 0.5 : 0, 1/6, 0.5];
  }

  function numberSprite(value) {
    let index = Math.log2(value) - 1;
    if (!Number.isFinite(index) || index < 0) index = 0;
    index = Math.min(11, Math.floor(index));
    return [index / 12, 0, 1/12, 1];
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      updateCamera();
    }
  }

  function drawScene(now) {
    resize();
    const dt = Math.min(40, now - lastFrame);
    lastFrame = now;
    updateCamera();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniformMatrix4fv(locations.viewProjection, false, viewProjection);

    composeModel(model, 0,-0.23,0, 2.48,.16,2.48);
    drawMesh(cube, textures.board, [0,0,1,1], [0.52,0.64,1], .28);

    for (let y=0; y<SIZE; y++) for (let x=0; x<SIZE; x++) {
      const [px,pz] = gridPosition(x,y);
      composeModel(model, px,0.01,pz, .49,.06,.49);
      drawMesh(cube, textures.cell, [0,0,1,1], [.72,.72,1], .12);
    }

    visualTiles.forEach((tile, id) => {
      const speed = Math.min(1, dt / MOVE_MS * 2.4);
      tile.x += (tile.targetX - tile.x) * speed;
      tile.y += (tile.targetY - tile.y) * speed;
      tile.age += dt;
      if (tile.dying) {
        visualTiles.delete(id);
        return;
      }
      const [px,pz] = gridPosition(tile.x,tile.y);
      const lift = .22;
      const s = tile.scale;
      composeModel(model, px,lift,pz, .48*s,.18*s,.48*s);
      drawMesh(cube, textures.tile, tileSprite(tile.value), [1,1,1], .18, .72);
      composeModel(model, px,lift+.195*s,pz, .37*s,1,.37*s);
      drawMesh(quad, textures.numbers, numberSprite(tile.value), [1,1,1], .28, .92);
    });

    requestAnimationFrame(drawScene);
  }

  function emptyBoard() {
    return Array.from({length: SIZE}, () => Array(SIZE).fill(null));
  }

  function newTile(value, x, y) {
    return {id: ++tileId, value, x, y, merged: false};
  }

  function start() {
    board = emptyBoard();
    score = 0;
    locked = false;
    visualTiles.clear();
    overlay.classList.remove("show");
    addRandom();
    addRandom();
    syncVisuals();
    updateScore();
  }

  function addRandom() {
    const cells = [];
    for (let y=0; y<SIZE; y++) for (let x=0; x<SIZE; x++) {
      if (!board[y][x]) cells.push({x,y});
    }
    if (!cells.length) return;
    const p = cells[Math.floor(Math.random() * cells.length)];
    board[p.y][p.x] = newTile(Math.random() < .9 ? 2 : 4, p.x, p.y);
  }

  function syncVisuals() {
    const alive = new Set();
    for (const row of board) for (const tile of row) {
      if (!tile) continue;
      alive.add(tile.id);
      let visual = visualTiles.get(tile.id);
      if (!visual) {
        visual = {
          x:tile.x, y:tile.y, targetX:tile.x, targetY:tile.y,
          value:tile.value, scale:1, age:0, dying:false
        };
        visualTiles.set(tile.id, visual);
      }
      visual.targetX = tile.x;
      visual.targetY = tile.y;
      visual.value = tile.value;
      visual.dying = false;
    }
    visualTiles.forEach((tile, id) => {
      if (!alive.has(id)) tile.dying = true;
    });
  }

  function updateScore(delta = 0) {
    scoreEl.textContent = score;
    if (score > best) {
      best = score;
      localStorage.setItem("neon2048-best", best);
      bestEl.textContent = best;
    }
  }

  function vector(dir) {
    return {
      left:{x:-1,y:0}, right:{x:1,y:0},
      up:{x:0,y:-1}, down:{x:0,y:1}
    }[dir];
  }

  function traversal(dir) {
    const xs = [0,1,2,3];
    const ys = [0,1,2,3];
    if (dir === "right") xs.reverse();
    if (dir === "down") ys.reverse();
    return {xs,ys};
  }

  function move(dir) {
    if (locked) return;
    const v = vector(dir);
    const {xs,ys} = traversal(dir);
    let moved = false;
    let gained = 0;
    for (const row of board) for (const t of row) if (t) t.merged = false;

    for (const y of ys) for (const x of xs) {
      const tile = board[y][x];
      if (!tile) continue;
      let nx = x;
      let ny = y;

      while (true) {
        const tx = nx + v.x;
        const ty = ny + v.y;
        if (tx < 0 || tx >= SIZE || ty < 0 || ty >= SIZE) break;
        const target = board[ty][tx];
        if (!target) {
          nx = tx;
          ny = ty;
          continue;
        }
        if (target.value === tile.value && !target.merged) {
          board[y][x] = null;
          target.value *= 2;
          target.merged = true;
          moved = true;
          gained += target.value;
        }
        break;
      }

      if (board[y][x] === tile && (nx !== x || ny !== y)) {
        board[y][x] = null;
        tile.x = nx;
        tile.y = ny;
        board[ny][nx] = tile;
        moved = true;
      }
    }

    if (!moved) {
      bump();
      return;
    }

    score += gained;
    updateScore(gained);
    syncVisuals();
    locked = true;
    setTimeout(() => {
      addRandom();
      syncVisuals();
      locked = false;
      if (!canMove()) overlay.classList.add("show");
    }, 105);
  }

  function bump() {
    boardWrap.animate(
      [{transform:"scale(1)"},{transform:"scale(.985)"},{transform:"scale(1)"}],
      {duration:160,easing:"ease-out"}
    );
  }

  function canMove() {
    for (let y=0; y<SIZE; y++) for (let x=0; x<SIZE; x++) {
      if (!board[y][x]) return true;
      if (x<SIZE-1 && board[y][x+1] && board[y][x].value===board[y][x+1].value) return true;
      if (y<SIZE-1 && board[y+1][x] && board[y][x].value===board[y+1][x].value) return true;
    }
    return false;
  }

  const keyMap = {
    ArrowLeft:"left", a:"left", A:"left",
    ArrowRight:"right", d:"right", D:"right",
    ArrowUp:"up", w:"up", W:"up",
    ArrowDown:"down", s:"down", S:"down"
  };

  addEventListener("keydown", event => {
    const dir = keyMap[event.key];
    if (dir) {
      event.preventDefault();
      move(dir);
    }
  });

  let startX = 0;
  let startY = 0;
  boardWrap.addEventListener("pointerdown", event => {
    startX = event.clientX;
    startY = event.clientY;
    boardWrap.setPointerCapture(event.pointerId);
  });
  boardWrap.addEventListener("pointerup", event => {
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.max(Math.abs(dx),Math.abs(dy)) < 24) return;
    move(Math.abs(dx)>Math.abs(dy) ? (dx>0?"right":"left") : (dy>0?"down":"up"));
  });
  document.getElementById("restart").onclick = start;
  document.getElementById("retry").onclick = start;
  addEventListener("resize", resize);
  start();
  requestAnimationFrame(drawScene);
})();
