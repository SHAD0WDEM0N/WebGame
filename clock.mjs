export const timedMinutes = [3, 5, 10];
const colors = ['w', 'b'];
const clockSides = [null, ...colors];

export class ChessClock {
  constructor(minutes) {
    this.minutes = minutes;
    this.remaining = { w: minutes * 60000, b: minutes * 60000 };
    this.active = null;
    this.expired = null;
    this.startedAt = 0;
  }

  timeLeft(side, now) {
    const elapsed = this.active === side ? Math.max(0, now - this.startedAt) : 0;
    return Math.max(0, this.remaining[side] - elapsed);
  }

  setTurn(side, now) {
    if (this.active === side || this.expired) return;
    if (this.active) this.remaining[this.active] = this.timeLeft(this.active, now);
    this.active = side;
    this.startedAt = now;
  }

  expire(now) {
    if (!this.active || this.timeLeft(this.active, now) > 0) return false;
    const loser = this.active;
    this.setTurn(null, now);
    this.expired = loser;
    return true;
  }

  snapshot(now) {
    return {
      minutes: this.minutes,
      remaining: { w: this.timeLeft('w', now), b: this.timeLeft('b', now) },
      active: this.active,
      expired: this.expired,
    };
  }

  static restore(state, now) {
    if (!timedMinutes.includes(state?.minutes)) return null;
    const { minutes, remaining, active, expired } = state;
    const limit = minutes * 60000;
    if (!clockSides.includes(active) || !clockSides.includes(expired)) return null;
    if (!colors.every((side) => Number.isFinite(remaining?.[side]) && remaining[side] >= 0 && remaining[side] <= limit)) return null;
    if (expired && (active || remaining[expired] !== 0)) return null;

    const clock = new ChessClock(minutes);
    clock.remaining = { w: remaining.w, b: remaining.b };
    clock.active = active;
    clock.expired = expired;
    clock.startedAt = now;
    return clock;
  }
}
