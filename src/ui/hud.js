// HUD：顶栏（双方信息与剩余球）、杆法选择器、抬杆、力度条、提示条、菜单 / 结算 / 帮助弹层。

import { ballCssColor, isStripeNumber } from '../render/textures.js';
import { GROUP_NAME, groupOf } from '../game/rules.js';
import { MAX_TIP_OFFSET } from '../physics/constants.js';

const $ = (id) => document.getElementById(id);
const MODE_NAME = { '8ball': '八球', '9ball': '九球', practice: '个人练习' };

function ballIcon(n) {
  const c = ballCssColor(n);
  const bg = isStripeNumber(n)
    ? `linear-gradient(#f5f2e8 0 24%, ${c} 24% 76%, #f5f2e8 76%)`
    : c;
  return `<span class="ball" style="background:${bg}"><i>${n}</i></span>`;
}

export class Hud {
  constructor(handlers) {
    this.h = handlers;
    this.menu = { mode: '8ball', vs: 'ai', level: 'medium' };
    this.tipX = 0;
    this.tipY = 0;
    this.elev = 0;
    this.helpOpen = false;
    this.toastTimer = 0;
    this.players = [];
    this.mode = '8ball';

    this.el = {
      cards: [$('p0'), $('p1')],
      modeName: $('modeName'),
      turnInfo: $('turnInfo'),
      toast: $('toast'),
      tipCanvas: $('tipCanvas'),
      tipText: $('tipText'),
      elev: $('elev'),
      elevText: $('elevText'),
      powerFill: $('powerFill'),
      powerText: $('powerText'),
      hint: $('hint'),
      menu: $('menu'),
      result: $('result'),
      help: $('help'),
      resume: $('btnResume'),
      mute: $('btnMute'),
      view: $('btnView'),
    };

    // 菜单里的分段选项
    document.querySelectorAll('.seg').forEach((seg) => {
      const key = seg.dataset.key;
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        this.menu[key] = b.dataset.v;
        seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        const practice = this.menu.mode === 'practice';
        $('vsRow').hidden = practice;
        $('levelRow').hidden = practice || this.menu.vs !== 'ai';
        $('btnStart').textContent = practice ? '开始练习' : '开始比赛';
      });
    });
    $('btnStart').addEventListener('click', () => this.h.onStart({ ...this.menu }));
    this.el.resume.addEventListener('click', () => this.h.onResume());
    $('btnAgain').addEventListener('click', () => this.h.onAgain());
    $('btnBack').addEventListener('click', () => this.h.onMenu());
    $('btnHelpClose').addEventListener('click', () => this.toggleHelp());
    $('btnView').addEventListener('click', () => this.h.onView());
    $('btnHelp').addEventListener('click', () => this.toggleHelp());
    this.el.mute.addEventListener('click', () => this.h.onMute());
    $('btnMenu').addEventListener('click', () => this.h.onMenu());
    $('placePracticeCue').addEventListener('click', () => this.h.onPracticeSetup(false));
    $('retryPractice').addEventListener('click', () => this.h.onPracticeSetup(true));
    $('preset').addEventListener('change', (e) => {
      if (!e.target.value) return;
      const [x, y, degrees] = e.target.value.split(',').map(Number);
      this.h.onTip(x, y);
      this.h.onElev(degrees);
      e.target.value = '';
    });

    this.el.elev.addEventListener('input', () => this.h.onElev(Number(this.el.elev.value)));

    // 杆法选择器
    const cv = this.el.tipCanvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = cv.height = Math.round(96 * dpr);
    this.tipDpr = dpr;
    let dragging = false;
    const pick = (e) => {
      const r = cv.getBoundingClientRect();
      const rad = r.width / 2 - 8;
      let x = (e.clientX - (r.left + r.width / 2)) / rad;
      let y = -(e.clientY - (r.top + r.height / 2)) / rad;
      const m = Math.hypot(x, y);
      if (m > MAX_TIP_OFFSET) {
        x *= MAX_TIP_OFFSET / m;
        y *= MAX_TIP_OFFSET / m;
      }
      this.h.onTip(x, y);
    };
    cv.addEventListener('pointerdown', (e) => {
      dragging = true;
      cv.setPointerCapture(e.pointerId);
      pick(e);
    });
    cv.addEventListener('pointermove', (e) => {
      if (dragging) pick(e);
    });
    const end = () => {
      dragging = false;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    this.drawTip();
  }

  setPlayers(players, mode) {
    this.players = players;
    this.mode = mode;
    const practice = mode === 'practice';
    $('practiceActions').hidden = !practice;
    $('presetRow').hidden = !practice;
    this.el.cards.forEach((c, i) => {
      c.hidden = practice;
      c.querySelector('.nm').textContent = players[i]?.name ?? '';
    });
    this.el.modeName.textContent = MODE_NAME[mode] || mode;
  }

  /**
   * @param {object} s { turn, legal, onTable, rules }
   */
  setTurn(s) {
    const { turn, legal, onTable, rules } = s;
    if (this.mode === 'practice') {
      this.el.turnInfo.textContent = `已打 ${s.shotCount} 杆`;
      this.setPracticeActions(s.state === 'aiming', s.canRetry);
      return;
    }
    this.el.cards.forEach((card, i) => {
      card.classList.toggle('active', i === turn);
      let group = '';
      let balls = [];
      if (rules.name === '8ball') {
        const g = rules.groups[i];
        if (g) {
          group = GROUP_NAME[g];
          balls = onTable.filter((n) => n !== 8 && groupOf(n) === g);
          if (!balls.length) balls = [8];
        } else {
          group = '未定组（先进哪组打哪组）';
        }
      } else {
        group = i === turn ? `目标球：${legal[0] ?? '—'} 号` : `台面剩 ${onTable.length} 颗`;
        balls = i === turn ? legal : [];
      }
      card.querySelector('.pgroup').textContent = group;
      card.querySelector('.pballs').innerHTML = balls.map(ballIcon).join('');
    });
    this.el.turnInfo.textContent = `${this.players[turn].name} 击球`;
  }

  setPracticeActions(canPlace, canRetry) {
    $('placePracticeCue').disabled = !canPlace;
    $('retryPractice').disabled = !canRetry;
  }

  toast(text, kind = 'ok', ms = 2600) {
    const t = this.el.toast;
    t.textContent = text;
    t.className = `show ${kind}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      t.className = '';
    }, ms);
  }

  clearToast() {
    clearTimeout(this.toastTimer);
    this.el.toast.className = '';
  }

  setPower(p) {
    this.el.powerFill.style.width = `${(p * 100).toFixed(1)}%`;
    this.el.powerText.textContent = `${Math.round(p * 100)}%`;
  }

  setHint(text) {
    this.el.hint.textContent = text;
    this.el.hint.parentElement.hidden = !text && document.body.classList.contains('first');
  }

  setReticle(ok) {
    $('reticle').hidden = ok == null;
    $('reticle').classList.toggle('invalid', ok === false);
  }

  flashTip() {
    clearTimeout(this.tipTimer);
    $('cuePanel').classList.add('peek');
    this.tipTimer = setTimeout(() => $('cuePanel').classList.remove('peek'), 1550);
  }

  flashPower(power) {
    const label = $('lastSpeed');
    label.textContent = '出杆力度  ' + Math.round(power * 100) + '%';
    label.hidden = false;
    clearTimeout(this.speedTimer);
    this.speedTimer = setTimeout(() => label.hidden = true, 1600);
  }

  setTip(x, y) {
    this.tipX = x;
    this.tipY = y;
    this.drawTip();
    const parts = [];
    if (y > 0.12) parts.push(`高杆 ${y.toFixed(1)}`);
    else if (y < -0.12) parts.push(`低杆 ${Math.abs(y).toFixed(1)}`);
    else parts.push('中杆');
    if (x > 0.12) parts.push(`右塞 ${x.toFixed(1)}`);
    else if (x < -0.12) parts.push(`左塞 ${Math.abs(x).toFixed(1)}`);
    this.el.tipText.textContent = parts.join(' · ');
  }

  setElevation(deg) {
    this.elev = deg;
    this.el.elev.value = String(deg);
    this.el.elevText.textContent = `${deg}°`;
  }

  drawTip() {
    const cv = this.el.tipCanvas;
    const ctx = cv.getContext('2d');
    const S = cv.width;
    const c = S / 2;
    const rad = S / 2 - 8 * this.tipDpr;
    ctx.clearRect(0, 0, S, S);
    const g = ctx.createRadialGradient(c - rad * 0.3, c - rad * 0.35, rad * 0.08, c, c, rad);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#c8c3b5');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(c, c, rad, 0, Math.PI * 2);
    ctx.fill();
    // 可击打范围
    ctx.strokeStyle = 'rgba(0,0,0,.22)';
    ctx.lineWidth = this.tipDpr;
    ctx.setLineDash([4 * this.tipDpr, 4 * this.tipDpr]);
    ctx.beginPath();
    ctx.arc(c, c, rad * MAX_TIP_OFFSET, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(0,0,0,.16)';
    ctx.beginPath();
    ctx.moveTo(c - rad, c);
    ctx.lineTo(c + rad, c);
    ctx.moveTo(c, c - rad);
    ctx.lineTo(c, c + rad);
    ctx.stroke();
    // 皮头
    const tx = c + this.tipX * rad;
    const ty = c - this.tipY * rad;
    ctx.fillStyle = '#2f6fb3';
    ctx.beginPath();
    ctx.arc(tx, ty, 8 * this.tipDpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * this.tipDpr;
    ctx.stroke();
  }

  showMenu(canResume = false) {
    document.body.classList.add('menuOpen');
    this.el.resume.classList.toggle('hidden', !canResume);
    this.el.menu.classList.remove('hidden');
  }

  hideMenu() {
    document.body.classList.remove('menuOpen');
    this.el.menu.classList.add('hidden');
  }

  get menuOpen() {
    return !this.el.menu.classList.contains('hidden');
  }

  showResult(title, reason) {
    $('resTitle').textContent = title;
    $('resReason').textContent = reason;
    this.el.result.classList.remove('hidden');
  }

  hideResult() {
    this.el.result.classList.add('hidden');
  }

  toggleHelp(force) {
    this.helpOpen = force === undefined ? !this.helpOpen : force;
    this.el.help.classList.toggle('hidden', !this.helpOpen);
    document.dispatchEvent(new Event('helpchange'));
  }

  setMuted(m) {
    this.el.mute.textContent = m ? '音效：关' : '音效：开';
  }

  setView(name) {
    this.el.view.textContent = `视角：${name}`;
  }

  fatal(text) {
    const f = $('fatal');
    f.textContent = text;
    f.style.display = 'grid';
  }
}
