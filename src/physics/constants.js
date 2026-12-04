// 物理常量（国际单位制：米 / 秒 / 千克）
// 数值主要参考公开的台球物理文献（Mathavan 等 2010 的库边碰撞模型、
// Marlow 的《The Physics of Pocket Billiards》），并按真实球台尺寸建模。

export const G = 9.81;

// 标准美式台球
export const BALL_RADIUS = 0.028575; // 2.25 英寸直径
export const BALL_DIAMETER = BALL_RADIUS * 2;
export const BALL_MASS = 0.17;
export const BALL_INERTIA = 0.4 * BALL_MASS * BALL_RADIUS * BALL_RADIUS;

// 台呢摩擦
export const MU_SLIDE = 0.2; // 滑动摩擦系数
export const MU_ROLL = 0.011; // 滚动摩擦系数（约 0.11 m/s² 的减速度）
export const MU_SPIN = 0.044; // 自旋摩擦（力矩 = MU_SPIN * m * g * R）

// 球与球
export const E_BALL = 0.95; // 球-球恢复系数
export const MU_BALL = 0.06; // 球-球摩擦系数（决定“投掷效应”）

// 球与库边
export const MU_CUSHION = 0.2; // 库边摩擦系数
export const CUSHION_NOSE_SIN = 0.27; // 库鼻高度 0.635 × 直径 → 接触点高出球心的比例

// 球与石板（跳球时）
export const E_TABLE = 0.5;

// 球杆
export const CUE_MASS = 0.54; // 19 oz
export const E_TIP = 0.72; // 皮头恢复系数
export const SQUIRT_COEFF = 0.075; // 加塞时的塞偏（母球偏转）强度
export const MAX_TIP_OFFSET = 0.6; // 皮头偏离球心的上限（以球半径为单位），超过即滑杆

// 仿真
export const SIM_DT = 1 / 480; // 固定物理步长
export const SLIDE_EPS = 1e-4; // 接触点滑动速度低于此值视为纯滚动
export const BOUNCE_MIN = 0.12; // 竖直反弹速度低于此值不再离台
export const STOP_SPEED = 4e-3; // 低于此速度直接判定静止
