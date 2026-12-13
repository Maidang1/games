// 用法向接近速度区分轻擦和正撞。同一物理步内的密集碰撞用一次球堆实录，
// 避免十几次几乎重合的波形叠加削顶。不同物理步的撞击保留各自的时间。
export function collectImpacts(events) {
  const impacts = [];
  for (let i = 0; i < events.length;) {
    const time = events[i].time;
    const hits = [];
    do {
      const e = events[i++];
      if (e.type === 'bb') {
        if (e.speed >= 0.055) hits.push(e);
      } else if (e.type === 'strike' || e.type === 'pocket' ||
                 ((e.type === 'cushion' || e.type === 'table') && e.speed >= 0.08)) {
        impacts.push(e);
      }
    } while (i < events.length && events[i].time === time);

    hits.sort((a, b) => b.speed - a.speed);
    if (hits.length >= 4 && hits[0].speed >= 2.2 && hits[3].speed > 0.35) {
      impacts.push({ ...hits[0], type: 'rack' });
    } else {
      impacts.push(...hits.slice(0, 3));
    }
  }
  return impacts;
}

// 每层的增益补偿录音本身的响度差异。力度在相邻两层间等功率过渡。
const CUE = [['cueSoft', 0.67], ['cue', 0.83], ['cueHard', 0.89]];
const BALL = [['ballSoft', 0.97], ['ball', 0.44], ['ballHard', 1]];

function blend(layers, speed, middle, hard, volume) {
  const t = speed < middle ? speed / middle : 1 + Math.min(1, (speed - middle) / (hard - middle));
  const i = t < 1 ? 0 : 1;
  const angle = (t - i) * Math.PI / 2;
  return [
    { key: layers[i][0], gain: layers[i][1] * volume * Math.cos(angle) },
    { key: layers[i + 1][0], gain: layers[i + 1][1] * volume * Math.sin(angle) },
  ].filter((v) => v.gain > 0.001);
}

export function impactVoices({ type, speed }) {
  const level = (full) => Math.min(1, speed / full) ** 0.58;
  switch (type) {
    case 'strike': return blend(CUE, speed, 3.2, 8.5, level(8.5));
    case 'bb': return blend(BALL, speed, 2.1, 5.8, level(5.8));
    case 'rack': return [{ key: 'rack', gain: 0.78 * level(8) }];
    case 'cushion': return [{ key: 'rail', gain: 0.47 * level(5), rate: 0.96 + 0.08 * level(5) }];
    // 落台比橡胶库边更短、更硬。落袋即使球速很慢也会有自重产生的闷响。
    case 'table': return [{ key: 'rail', gain: 0.32 * level(3), rate: 1.35 }];
    case 'pocket': return [{ key: 'pocket', gain: 0.31 + 0.21 * level(4) }];
    default: return [];
  }
}
