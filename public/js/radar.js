/**
 * AppMap: Interactive Orbital Radar Galaxy
 * Renders an animated canvas with localhost at the center, concentric orbital rings,
 * rotating sweep beam, and interactive application nodes with hover/click effects.
 * Supports light & dark themes, node pinning, and direct 1-click app launching.
 */

class RadarGalaxy {
  constructor(canvasId, tooltipId) {
    this.canvas = document.getElementById(canvasId);
    this.tooltip = document.getElementById(tooltipId);
    this.ctx = this.canvas.getContext('2d');
    
    this.apps = [];
    this.nodes = [];
    this.hoveredNode = null;
    this.pinnedNode = null;
    this.isMouseInTooltip = false;
    this.sweepAngle = 0;
    this.isSweepActive = true;
    this.animId = null;

    // Center and scaling
    this.centerX = 0;
    this.centerY = 0;
    this.dpr = window.devicePixelRatio || 1;

    // Ring radii config
    this.rings = [
      { id: 'web', min: 3000, max: 5999, r: 120, label: '3000-5999: Web Devs', color: '#00f2fe' },
      { id: 'api', min: 6000, max: 8999, r: 195, label: '6000-8999: APIs & Backends', color: '#9d4edd' },
      { id: 'ai', min: 9000, max: 15000, r: 265, label: '9000-15000: AI & DBs', color: '#10b981' },
      { id: 'sys', min: 15001, max: 65535, r: 330, label: '>15000: System & High', color: '#64748b' }
    ];

    this.init();
  }

  /**
   * Canvas can't use CSS vars, so snapshot the active skin's tokens whenever it
   * changes. Called from UIController.applyTheme().
   */
  readThemeColors() {
    const cs = getComputedStyle(document.body);
    const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
    this.theme = {
      accent: v('--neon-cyan', '#00f2fe'),
      purple: v('--neon-purple', '#9d4edd'),
      green: v('--neon-green', '#10b981'),
      amber: v('--neon-amber', '#f59e0b'),
      grid: v('--canvas-grid', 'rgba(255,255,255,0.07)'),
      label: v('--canvas-label', 'rgba(255,255,255,0.7)'),
      surface: v('--bg-surface', '#0b101d'),
      elevated: v('--bg-surface-elevated', '#1a233a'),
      ink: v('--text-highlight', '#ffffff'),
      dim: v('--text-dim', '#475569'),
      favorite: v('--favorite', '#facc15'),
      onFavorite: v('--on-favorite', '#1c1500')
    };

    // Orbital ring hues follow the skin too, otherwise every skin draws the same radar
    if (this.rings) {
      this.rings[0].color = this.theme.accent;
      this.rings[1].color = this.theme.purple;
      this.rings[2].color = this.theme.green;
      this.rings[3].color = this.theme.dim;
    }
  }

  init() {
    this.externalHoverPort = null;
    this.readThemeColors();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    // Docking/collapsing the navigator changes width without a window resize
    if (window.ResizeObserver && this.canvas.parentElement) {
      let lastW = 0, lastH = 0;
      this.resizeObserver = new ResizeObserver(entries => {
        const r = entries[0]?.contentRect;
        if (!r || (Math.abs(r.width - lastW) < 1 && Math.abs(r.height - lastH) < 1)) return;
        lastW = r.width; lastH = r.height;
        this.resize();
      });
      this.resizeObserver.observe(this.canvas.parentElement);
    }

    // Tooltip hover persistence
    if (this.tooltip) {
      this.tooltip.addEventListener('mouseenter', () => {
        this.isMouseInTooltip = true;
      });
      this.tooltip.addEventListener('mouseleave', () => {
        this.isMouseInTooltip = false;
        if (!this.pinnedNode && !this.hoveredNode) {
          this.hideTooltip();
        }
      });
    }

    // Mouse interactions on Canvas
    this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());
    this.canvas.addEventListener('click', (e) => this.handleClick(e));
    this.canvas.addEventListener('dblclick', (e) => this.handleDblClick(e));

    // Controls
    const resetBtn = document.getElementById('radarResetBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        this.unpin();
        this.resize();
        window.ui?.showToast('Radar view centered', 'info');
      });
    }

    const animToggle = document.getElementById('radarAnimationToggle');
    if (animToggle) {
      animToggle.addEventListener('click', () => {
        this.isSweepActive = !this.isSweepActive;
        animToggle.classList.toggle('active', this.isSweepActive);
        animToggle.textContent = this.isSweepActive ? '🌀 Sweep: ON' : '⏸️ Sweep: OFF';
      });
    }

    this.startLoop();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = rect.width || 800;
    const h = rect.height || 680;

    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.width = w;
    this.height = h;
    this.centerX = w / 2;
    this.centerY = h / 2;

    // Scale ring radii proportionally if window is small
    const scaleFactor = Math.min(1, Math.min(w / 800, h / 700));
    this.rings[0].r = 115 * scaleFactor;
    this.rings[1].r = 185 * scaleFactor;
    this.rings[2].r = 250 * scaleFactor;
    this.rings[3].r = 315 * scaleFactor;

    this.layoutNodes();
  }

  setApps(apps) {
    this.apps = apps || [];
    this.layoutNodes();
  }

  layoutNodes() {
    this.nodes = [];
    if (!this.apps.length) return;

    // Group apps by ring
    const ringBuckets = { 0: [], 1: [], 2: [], 3: [] };

    for (const app of this.apps) {
      // Don't place self at orbit, self is center
      if (app.isSelf) continue;

      const p = app.port;
      let ringIndex = 3; // default outer
      if (p >= 3000 && p <= 5999) ringIndex = 0;
      else if (p >= 6000 && p <= 8999) ringIndex = 1;
      else if (p >= 9000 && p <= 15000) ringIndex = 2;
      
      ringBuckets[ringIndex].push(app);
    }

    // Distribute angles evenly along each ring
    for (let rIdx = 0; rIdx < 4; rIdx++) {
      const items = ringBuckets[rIdx];
      const radius = this.rings[rIdx].r;
      const count = items.length;
      if (count === 0) continue;

      const angleStep = (Math.PI * 2) / count;
      const offset = (rIdx * 0.45);

      items.forEach((app, i) => {
        const angle = offset + (i * angleStep);
        const x = this.centerX + Math.cos(angle) * radius;
        const y = this.centerY + Math.sin(angle) * radius;

        this.nodes.push({
          app,
          x,
          y,
          radius: (app.isHttp && app.status === 200 ? 15 : 12) + (app.isFavorite ? 4 : 0),
          color: this.getNodeColor(app),
          ringIndex: rIdx,
          angle
        });
      });
    }

    // If previously pinned node is still here, re-link it and refresh its
    // telemetry in place (a full tooltip rebuild would break hover/clicks).
    if (this.pinnedNode) {
      const prevApp = this.pinnedNode.app;
      let found = this.nodes.find(n => n.app.port === prevApp.port);
      if (!found && prevApp.isSelf) {
        const hubApp = this.apps.find(a => a.isSelf);
        if (hubApp) found = { app: hubApp, x: this.centerX, y: this.centerY, radius: 18 };
      }
      if (found) {
        this.pinnedNode = found;
        if (prevApp.title !== found.app.title || prevApp.isFavorite !== found.app.isFavorite || this.tooltip.classList.contains('hidden')) {
          this.showTooltip(found, true);
        } else {
          window.Telemetry?.patch(this.tooltip, [found.app]);
          this.positionTooltip(found);
        }
      } else {
        this.unpin();
      }
    }
  }

  /** Highlight a node from outside the canvas (navigator row hover). */
  setExternalHover(port) {
    this.externalHoverPort = port ? Number(port) : null;
  }

  findNodeByPort(port) {
    const p = Number(port);
    const node = this.nodes.find(n => n.app.port === p);
    if (node) return node;
    const hubApp = this.apps.find(a => a.isSelf && a.port === p);
    return hubApp ? { app: hubApp, x: this.centerX, y: this.centerY, radius: 18 } : null;
  }

  /** Pin a node by port (navigator row click). */
  pinByPort(port) {
    const node = this.findNodeByPort(port);
    if (!node) {
      window.ui?.showToast(`:${port} is not visible on the radar with current filters`, 'info');
      return;
    }
    this.pinnedNode = node;
    this.showTooltip(node, true);
  }

  /** Keep the tooltip fully inside the canvas wrapper. */
  positionTooltip(node) {
    const wrap = this.canvas.parentElement;
    if (!wrap || !this.tooltip) return;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    const tw = this.tooltip.offsetWidth || 300;
    const th = this.tooltip.offsetHeight || 220;
    const margin = 8;

    let left = node.x - tw / 2;
    left = Math.max(margin, Math.min(left, W - tw - margin));

    let top = node.y - th - 22;
    if (top < margin) top = node.y + 26; // flip below the node
    top = Math.max(margin, Math.min(top, H - th - margin));

    this.tooltip.style.transform = 'none';
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${top}px`;
  }

  getNodeColor(app) {
    const t = this.theme || {};
    if (app.category === 'web') return t.accent || '#00f2fe';
    if (app.category === 'api') return t.purple || '#9d4edd';
    if (app.category === 'ai') return t.green || '#10b981';
    if (app.category === 'db') return t.amber || '#f59e0b';
    return t.dim || '#64748b';
  }

  startLoop() {
    const loop = () => {
      this.draw();
      if (this.isSweepActive) {
        this.sweepAngle += 0.015;
        if (this.sweepAngle > Math.PI * 2) this.sweepAngle -= Math.PI * 2;
      }
      this.animId = requestAnimationFrame(loop);
    };
    loop();
  }

  draw() {
    const ctx = this.ctx;
    const isLight = document.body.classList.contains('is-light');
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Rings & Crosshairs
    this.drawBackgroundRings(isLight);

    // 2. Radar Sweep Beam
    if (this.isSweepActive) {
      this.drawSweepBeam(isLight);
    }

    // 3. Laser Beam to Active/Hovered/Pinned Node (navigator hover takes priority)
    const externalNode = this.externalHoverPort ? this.nodes.find(n => n.app.port === this.externalHoverPort) : null;
    const activeTarget = externalNode || this.pinnedNode || this.hoveredNode;
    if (activeTarget) {
      this.drawLaserBeam(activeTarget, isLight);
    }

    // 4. Center Localhost Hub
    this.drawCenterHub(isLight);

    // 5. App Nodes
    this.drawNodes(isLight);
  }

  drawBackgroundRings(isLight) {
    const ctx = this.ctx;
    const cx = this.centerX;
    const cy = this.centerY;

    // Crosshairs
    ctx.beginPath();
    ctx.strokeStyle = this.theme.grid;
    ctx.lineWidth = 1;
    ctx.moveTo(cx - 360, cy);
    ctx.lineTo(cx + 360, cy);
    ctx.moveTo(cx, cy - 360);
    ctx.lineTo(cx, cy + 360);
    ctx.stroke();

    // Concentric Rings
    for (const ring of this.rings) {
      ctx.beginPath();
      ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
      ctx.strokeStyle = isLight ? (ring.color + '44') : (ring.color + '22');
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ring Label along upper arc
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = isLight ? this.theme.dim : (ring.color + '88');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(ring.label, cx, cy - ring.r - 5);
    }
  }

  drawSweepBeam(isLight) {
    const ctx = this.ctx;
    const cx = this.centerX;
    const cy = this.centerY;
    const maxR = this.rings[3].r + 20;

    ctx.save();
    ctx.translate(cx, cy);

    // Gradient Arc Sector
    const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, maxR);
    if (isLight) {
      grad.addColorStop(0, 'rgba(2, 132, 199, 0.16)');
      grad.addColorStop(0.7, 'rgba(2, 132, 199, 0.04)');
      grad.addColorStop(1, 'rgba(2, 132, 199, 0)');
    } else {
      grad.addColorStop(0, 'rgba(0, 242, 254, 0.22)');
      grad.addColorStop(0.7, 'rgba(0, 242, 254, 0.05)');
      grad.addColorStop(1, 'rgba(0, 242, 254, 0)');
    }

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, maxR, this.sweepAngle - 0.4, this.sweepAngle, false);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Leading radar beam
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(this.sweepAngle) * maxR, Math.sin(this.sweepAngle) * maxR);
    ctx.strokeStyle = this.theme.accent;
    ctx.lineWidth = 1.5;
    ctx.shadowColor = this.theme.accent;
    ctx.shadowBlur = 8;
    ctx.stroke();

    ctx.restore();
  }

  drawLaserBeam(node, isLight) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(this.centerX, this.centerY);
    ctx.lineTo(node.x, node.y);
    ctx.strokeStyle = node.color;
    ctx.lineWidth = 2;
    ctx.shadowColor = node.color;
    ctx.shadowBlur = 12;
    ctx.stroke();

    // Pulsing packet traveling along the beam
    const time = Date.now() / 400;
    const progress = (time % 1);
    const px = this.centerX + (node.x - this.centerX) * progress;
    const py = this.centerY + (node.y - this.centerY) * progress;

    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = this.theme.ink;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 10;
    ctx.fill();

    ctx.restore();
  }

  drawCenterHub(isLight) {
    const ctx = this.ctx;
    const cx = this.centerX;
    const cy = this.centerY;

    ctx.save();
    // Center glowing halo
    const halo = ctx.createRadialGradient(cx, cy, 5, cx, cy, 38);
    halo.addColorStop(0, `color-mix(in srgb, ${this.theme.accent} ${isLight ? 25 : 40}%, transparent)`);
    halo.addColorStop(1, 'rgba(0, 242, 254, 0)');
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    // Center Core
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fillStyle = this.theme.surface;
    ctx.strokeStyle = this.theme.accent;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = this.theme.accent;
    ctx.shadowBlur = isLight ? 8 : 14;
    ctx.stroke();
    ctx.fill();

    // Hub Icon / Text
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillStyle = this.theme.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = 0;
    ctx.fillText('10000', cx, cy - 2);

    ctx.font = 'bold 7px sans-serif';
    ctx.fillStyle = this.theme.accent;
    ctx.fillText('HUB', cx, cy + 7);

    ctx.restore();
  }

  drawNodes(isLight) {
    const ctx = this.ctx;

    // Favorites last, so their names stay on top where space is tight
    const nodes = [...this.nodes].sort((a, b) => a.app.isFavorite - b.app.isFavorite);
    for (const node of nodes) {
      const isHovered = this.hoveredNode === node || this.externalHoverPort === node.app.port;
      const isPinned = this.pinnedNode === node;
      const app = node.app;

      ctx.save();

      // Radial thermal arcs: outer = CPU, inner = RAM (angle proportional to load)
      if (window.Telemetry && Telemetry.hasMetrics(app)) {
        const startA = -Math.PI / 2;
        const cpuFrac = Telemetry.cpuBarPct(app.cpuPercent) / 100;
        const memFrac = Telemetry.memBarPct(app.memoryMb) / 100;
        const rOuter = node.radius + 9;
        const rInner = node.radius + 5.5;

        ctx.lineCap = 'round';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = this.theme.grid;
        ctx.beginPath(); ctx.arc(node.x, node.y, rOuter, 0, Math.PI * 2); ctx.stroke();

        if (cpuFrac > 0.005) {
          ctx.strokeStyle = Telemetry.tierColor(Telemetry.cpuTier(app.cpuPercent));
          ctx.beginPath(); ctx.arc(node.x, node.y, rOuter, startA, startA + Math.max(0.12, cpuFrac * Math.PI * 2)); ctx.stroke();
        }
        if (memFrac > 0.005) {
          ctx.lineWidth = 2;
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = Telemetry.tierColor(Telemetry.memTier(app.memoryMb));
          ctx.beginPath(); ctx.arc(node.x, node.y, rInner, startA, startA + Math.max(0.12, memFrac * Math.PI * 2)); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.lineCap = 'butt';
      }

      // Active Pulse Ring for responsive HTTP 200 apps
      if (app.isHttp && app.status === 200) {
        const pulse = (Date.now() / 1000 + node.angle) % 2;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + (pulse * 8), 0, Math.PI * 2);
        ctx.strokeStyle = node.color;
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = Math.max(0, 1 - pulse / 2) * 0.7;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Pinned halo ring
      if (isPinned) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = 10;
        ctx.stroke();
      }

      // Favorite Golden Halo
      if (app.isFavorite) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = this.theme.favorite;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = this.theme.favorite;
        ctx.shadowBlur = 6;
        ctx.stroke();
      }

      // Port Shift Amber Indicator
      if (app.hasPortChanged && app.previousPort) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Main Node Circle
      ctx.beginPath();
      ctx.arc(node.x, node.y, (isHovered || isPinned) ? node.radius + 3 : node.radius, 0, Math.PI * 2);
      ctx.fillStyle = (isHovered || isPinned) ? this.theme.elevated : this.theme.surface;
      ctx.strokeStyle = node.color;
      ctx.lineWidth = (isHovered || isPinned) ? 3 : 2;
      ctx.shadowColor = node.color;
      ctx.shadowBlur = (isHovered || isPinned) ? 16 : 8;
      ctx.fill();
      ctx.stroke();

      // Star badge mark on node
      if (app.isFavorite) {
        const badgeX = node.x + node.radius * 0.8;
        const badgeY = node.y - node.radius * 0.8;
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = this.theme.favorite;
        ctx.fill();
        ctx.font = 'bold 10px sans-serif';
        ctx.fillStyle = this.theme.onFavorite;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', badgeX, badgeY + 0.5);
      }

      // Node Label (Port Number)
      ctx.shadowBlur = 0;
      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.fillStyle = this.theme.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      
      const portStr = String(app.port);
      ctx.fillText(portStr.length > 4 ? portStr.slice(-4) : portStr, node.x, node.y);

      // App Title below node
      if (isHovered || isPinned || app.isFavorite || node.ringIndex <= 1 || this.nodes.length <= 20) {
        const iconPrefix = app.customIcon ? `${app.customIcon} ` : (app.hasPortChanged ? '🔄 ' : '');
        const isStrong = isHovered || isPinned || app.isFavorite;
        const labelY = node.y + node.radius + 18;
        ctx.font = `${app.isFavorite ? 'bold 12px' : '11px'} "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = isStrong ? this.theme.ink : this.theme.label;
        this.fillLabel(iconPrefix + this.truncate(app.title, 24), node.x, labelY);
        if (app.nameLabel) {
          ctx.font = '10px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = this.theme.label;
          this.fillLabel(this.truncate(app.nameLabel, 24), node.x, labelY + 13);
        }
      }

      ctx.restore();
    }
  }

  /** Text with an outline in the background color, so it stays readable over the ring captions. */
  fillLabel(text, x, y) {
    this.ctx.strokeStyle = this.theme.surface;
    this.ctx.lineWidth = 4;
    this.ctx.lineJoin = 'round';
    this.ctx.strokeText(text, x, y);
    this.ctx.fillText(text, x, y);
  }

  handleMouseMove(e) {
    if (this.isMouseInTooltip) return;

    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    let hit = null;
    for (const node of this.nodes) {
      const dist = Math.hypot(node.x - mx, node.y - my);
      if (dist <= node.radius + 8) {
        hit = node;
        break;
      }
    }

    if (hit !== this.hoveredNode) {
      this.hoveredNode = hit;
      if (hit) {
        this.canvas.style.cursor = 'pointer';
        // If not pinned, show preview
        if (!this.pinnedNode) {
          this.showTooltip(hit, false);
        }
      } else {
        this.canvas.style.cursor = 'crosshair';
        if (!this.pinnedNode && !this.isMouseInTooltip) {
          this.hideTooltip();
        }
      }
    }
  }

  handleMouseLeave() {
    this.hoveredNode = null;
    if (!this.pinnedNode && !this.isMouseInTooltip) {
      this.hideTooltip();
    }
  }

  handleClick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Check hit on nodes
    let hit = null;
    for (const node of this.nodes) {
      const dist = Math.hypot(node.x - mx, node.y - my);
      if (dist <= node.radius + 8) {
        hit = node;
        break;
      }
    }

    if (hit) {
      // Pin this node and show interactive action card
      this.pinnedNode = hit;
      this.showTooltip(hit, true);
      window.navigatorPanel?.highlight(hit.app.port, true);
    } else {
      // Check center hub hit
      const centerDist = Math.hypot(mx - this.centerX, my - this.centerY);
      if (centerDist <= 24) {
        const hubApp = this.apps.find(a => a.isSelf);
        if (hubApp) {
          this.pinnedNode = { app: hubApp, x: this.centerX, y: this.centerY, radius: 18 };
          this.showTooltip(this.pinnedNode, true);
          window.navigatorPanel?.highlight(hubApp.port, true);
          return;
        }
      }

      // Clicked outside: unpin
      this.unpin();
    }
  }

  handleDblClick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    for (const node of this.nodes) {
      const dist = Math.hypot(node.x - mx, node.y - my);
      if (dist <= node.radius + 8) {
        this.openAppUrl(node.app);
        break;
      }
    }
  }

  showTooltip(node, isPinned = false) {
    const app = node.app;
    const isRemote = window.appState ? window.appState.isRemoteClient() : false;
    const targetUrl = window.appState ? window.appState.getAppTargetUrl(app) : (app.customUrl || `http://localhost:${app.port}`);
    const lanIp = app.primaryLanIp || window.appState?.primaryLanIp || '127.0.0.1';
    const effectiveHost = window.appState ? window.appState.getEffectiveHost(app) : 'localhost';

    this.tooltip.classList.remove('hidden');
    this.tooltip.classList.toggle('pinned', isPinned);

    const statusClass = app.isHttp ? (app.status === 200 ? 'online-200' : 'online-warn') : (app.isRawTcp ? 'raw-tcp' : (app.isOnline ? 'online-warn' : 'offline'));
    const statusText = app.isHttp ? `${app.status} ${app.statusText || 'OK'}` : (app.statusText || 'TCP Service');

    const portShiftHtml = (app.hasPortChanged && app.previousPort) ? `
      <span class="port-shift-badge" title="${this.escapeHtml(app.portChangedText || '')}">
        🔄 :${app.previousPort} → :${app.port}
      </span>
    ` : '';

    const bindingBadge = app.isNetworkExposed ? `
      <span class="binding-badge badge-lan" title="Bound to ${this.escapeHtml(app.bindingLabel || '0.0.0.0')}: Accessible over LAN">🌐 LAN</span>
    ` : `
      <span class="binding-badge badge-local" title="Bound to ${this.escapeHtml(app.bindingLabel || '127.0.0.1')}: Local loopback only">🔒 Local</span>
    `;

    let iconHtml = '';
    if (app.customIcon) {
      if (app.customIcon.startsWith('http') || app.customIcon.startsWith('/') || app.customIcon.startsWith('data:')) {
        iconHtml = `<img src="${this.escapeHtml(app.customIcon)}" style="width:20px; height:20px; object-fit:contain; vertical-align:middle; margin-right:6px;" alt="">`;
      } else {
        iconHtml = `<span style="font-size:1.2rem; margin-right:6px; vertical-align:middle;">${this.escapeHtml(app.customIcon)}</span>`;
      }
    } else if (app.favicon) {
      const src = (app.favicon.startsWith('data:') || app.favicon.startsWith('/api/app-icon/')) 
        ? app.favicon 
        : `/api/favicon-proxy?url=${encodeURIComponent(app.favicon)}`;
      iconHtml = `<img src="${this.escapeHtml(src)}" style="width:20px; height:20px; object-fit:contain; vertical-align:middle; margin-right:6px;" onerror="this.style.display='none';" alt="">`;
    }

    // Network row with quick copy
    let networkBoxHtml = '';
    if (app.isNetworkExposed) {
      const lanTarget = `${window.appState.getSchemeOf(app)}://${lanIp}:${app.port}`;
      const localTarget = window.appState.getLocalUrl(app);
      networkBoxHtml = `
        <div class="tooltip-network-row">
          <div class="tooltip-network-item">
            <span>🌐 LAN: <strong>${lanIp}:${app.port}</strong></span>
            <button class="tooltip-copy-btn" onclick="navigator.clipboard.writeText('${lanTarget}'); window.ui?.showToast('Copied: ${lanTarget}', 'success'); event.stopPropagation();" title="Copy LAN URL">Copy</button>
          </div>
          <div class="tooltip-network-item">
            <span>💻 Local: <strong>localhost:${app.port}</strong></span>
            <button class="tooltip-copy-btn" onclick="navigator.clipboard.writeText('${localTarget}'); window.ui?.showToast('Copied: ${localTarget}', 'success'); event.stopPropagation();" title="Copy Localhost URL">Copy</button>
          </div>
        </div>
      `;
    } else {
      networkBoxHtml = `
        <div class="tooltip-network-row">
          <div class="tooltip-network-item" style="color:#94a3b8;">
            <span>🔒 Loopback Only: <strong>127.0.0.1:${app.port}</strong></span>
            <button class="tooltip-copy-btn" onclick="navigator.clipboard.writeText('${window.appState.getLocalUrl(app)}'); window.ui?.showToast('Copied loopback URL', 'success'); event.stopPropagation();" title="Copy Loopback URL">Copy</button>
          </div>
          ${isRemote ? `<div style="font-size:0.68rem; color:#fbbf24; margin-top:2px;">⚠️ Bound to host loopback only. Not directly reachable across LAN.</div>` : ''}
        </div>
      `;
    }

    let openBtnText = '🚀 Open in Browser';
    if (app.isLoopbackOnly && isRemote) {
      openBtnText = '🔒 Open (Localhost Only)';
    } else if (effectiveHost !== 'localhost' && effectiveHost !== '127.0.0.1') {
      openBtnText = `🚀 Open on ${effectiveHost}`;
    }

    this.tooltip.innerHTML = `
      <div class="tooltip-header">
        <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
          <span class="tooltip-port-badge">:${app.port}</span>
          ${bindingBadge}
          <span class="status-badge ${statusClass}">
            <span class="status-dot"></span>
            <span>${this.escapeHtml(statusText)}</span>
          </span>
          ${portShiftHtml}
        </div>
        ${isPinned ? `<button class="tooltip-close-btn" onclick="window.radar.unpin(); event.stopPropagation();" title="Close">&times;</button>` : ''}
      </div>

      <div class="tooltip-title">
        ${iconHtml}<span>${this.escapeHtml(app.title)}</span>
        ${app.nameLabel ? `<span class="name-label" title="Another app has the same name">${this.escapeHtml(app.nameLabel)}</span>` : ''}
      </div>
      ${app.description ? `<p class="card-description tooltip-description">${this.escapeHtml(app.description)}</p>` : ''}

      ${window.previews?.html(app, isPinned) || ''}

      <div class="tooltip-meta-row">
        <span class="tooltip-framework-pill">${this.escapeHtml(describeApp(app))}</span>
        <span class="tooltip-latency">${app.latencyMs ? `⚡ ${app.latencyMs}ms` : ''}</span>
        ${app.pid ? `<span class="code-font">${this.escapeHtml(app.processName || '')} • PID ${app.pid}</span>` : ''}
      </div>

      ${window.Telemetry ? Telemetry.stripHtml(app, { sparkWidth: 56 }) : ''}

      ${app.cwd ? `<div class="tooltip-cwd" title="${this.escapeHtml(app.cwd)}">📂 ${this.escapeHtml(app.cwd)}</div>` : ''}

      ${networkBoxHtml}

      <!-- Direct Prominent Open Button -->
      <a href="${this.escapeHtml(targetUrl)}" target="_blank" rel="noopener noreferrer" class="tooltip-open-big" onclick="window.radar.openAppUrl(window.appState.getAppByPort(${app.port})); event.stopPropagation();">
        <span>${this.escapeHtml(openBtnText)}</span>
        <span>↗</span>
      </a>

      <!-- Quick Action Secondary Buttons -->
      <div class="tooltip-actions" style="margin-top: 0.5rem;">
        <button class="tooltip-btn tooltip-btn-secondary" onclick="window.modal.openEditModal(window.appState.getAppByPort(${app.port})); event.stopPropagation();">
          ✏️ Inspect / Edit
        </button>
        <button class="tooltip-btn tooltip-btn-secondary ${app.isFavorite ? 'active' : ''}" onclick="window.appState.toggleFavorite(${app.port}, window.appState.getAppByPort(${app.port})?.fingerprint); event.stopPropagation();" title="${app.isFavorite ? 'Remove from favorites' : 'Add to favorites'}">
          ${app.isFavorite ? '★ Starred' : '☆ Star'}
        </button>
        ${PhoneDialog.buttonHtml(app, 'tooltip-btn tooltip-btn-secondary', ' Phone')}
      </div>
    `;

    this.positionTooltip(node);
    if (isPinned) window.appState?.askForPreviews();
  }

  openAppUrl(app) {
    if (!app) return;
    const targetUrl = window.appState ? window.appState.getAppTargetUrl(app) : (app.customUrl || `http://localhost:${app.port}`);
    
    // Open directly in browser tab
    window.open(targetUrl, '_blank');

    // Also trigger system open via backend
    fetch('/api/actions/open-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl })
    }).catch(() => {});

    window.ui?.showToast(`Opening ${app.title} (${targetUrl})`, 'success');
  }

  unpin() {
    this.pinnedNode = null;
    this.hideTooltip();
    window.navigatorPanel?.highlight(null, false);
  }

  hideTooltip() {
    this.tooltip.classList.add('hidden');
    this.tooltip.classList.remove('pinned');
  }

  truncate(str, max) {
    if (!str) return '';
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
}

window.RadarGalaxy = RadarGalaxy;
