// 第一人称按实际触球速度出杆。输入事件的时间单位为 ms，距离单位为 m。
import { CUE_V_MIN, CUE_V_MAX, POWER_GAMMA } from '../physics/cue.js';

export const REST_GAP = 0.028;
const METRES_PER_PIXEL = 0.0014;
const WINDOW_MS = 48;

export class StrokeController {
  constructor() {
    this.cancel();
  }

  cancel() {
    this.active = false;
    this.pull = REST_GAP;
    this.samples = [];
    this.armed = false;
  }

  begin(time, limit) {
    this.cancel();
    this.active = true;
    this.limit = limit;
    this.samples.push({ time, pull: this.pull });
  }

  move(dy, time) {
    if (!this.active || !dy) return null;
    const last = this.samples.at(-1);
    const next = Math.min(this.limit, this.pull + dy * METRES_PER_PIXEL);
    this.pull = Math.max(this.armed ? 0 : 0.006, next);
    if (dy > 0) {
      // 每次重新后抽都开始一段新的前推，不能把上一趟试杆的速度带进来。
      this.samples = [];
      if (this.pull >= REST_GAP + 0.008) this.armed = true;
    }
    // 在两个输入样本之间插值出触球时刻，越过球面的部分不参与测速。
    const contactTime = next < 0 && this.armed
      ? last.time + (time - last.time) * last.pull / (last.pull - next)
      : time;
    this.samples.push({ time: contactTime, pull: this.pull });
    const start = contactTime - WINDOW_MS;
    while (this.samples.length > 2 && this.samples[1].time <= start) this.samples.shift();
    if (this.pull > 0) return null;

    const [a, b] = this.samples;
    const fraction = Math.max(0, start - a.time) / Math.max(0.01, b.time - a.time);
    const distance = a.pull + (b.pull - a.pull) * fraction;
    const ms = Math.max(2, Math.min(WINDOW_MS, contactTime - a.time));
    const speed = Math.min(CUE_V_MAX, Math.max(CUE_V_MIN, 1000 * distance / ms));
    this.cancel();
    return Math.pow((speed - CUE_V_MIN) / (CUE_V_MAX - CUE_V_MIN), 1 / POWER_GAMMA);
  }
}
