export class Rolling {
  private v: number[] = [];
  constructor(private n = 100) {}
  push(x: number) {
    this.v.push(x);
    if (this.v.length > this.n) this.v.shift();
  }
  get avg() {
    return this.v.length ? this.v.reduce((a, b) => a + b, 0) / this.v.length : 0;
  }
  get p95() {
    if (!this.v.length) return 0;
    const s = [...this.v].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
  }
}

export const SEG_CLASSES = ["background", "hair", "body-skin", "face-skin", "clothes", "others"];
export const SEG_COLORS: [number, number, number][] = [
  [0, 0, 0],
  [255, 165, 0],
  [255, 99, 132],
  [54, 162, 235],
  [75, 192, 92],
  [160, 160, 160],
];
