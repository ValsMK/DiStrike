import { memo } from "react";

const trees = (
  offset: number,
  n: number,
  step: number,
  base: number,
  size: number,
  color: string,
  bend: number,
) =>
  Array.from({ length: n }, (_, i) => (
    <use
      key={i}
      href="#pine"
      fill={color}
      transform={
        "translate(" +
        (offset + i * step) +
        " " +
        (base + bend * i) +
        ") scale(" +
        size * (0.62 + 0.38 * Math.sin(i * i * 16.88)) +
        ")"
      }
    />
  ));

export const Cover = memo(function Cover() {
  return (
    <svg className="cover" viewBox="0 0 900 238" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#2e276e" />
          <stop offset=".45" stopColor="#7863cf" />
          <stop offset=".78" stopColor="#ef9fc0" />
          <stop offset="1" stopColor="#6851bd" />
        </linearGradient>
        <radialGradient id="haze">
          <stop stopColor="#ffd4df" stopOpacity=".6" />
          <stop offset="1" stopColor="#ffb5ce" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lake" x2="0" y2="1">
          <stop stopColor="#c497ef" />
          <stop offset="1" stopColor="#4a409f" />
        </linearGradient>
        <linearGradient id="shade">
          <stop stopColor="#211d54" />
          <stop offset=".42" stopColor="#292253" stopOpacity=".72" />
          <stop offset=".75" stopColor="#3a2f75" stopOpacity="0" />
        </linearGradient>
        <path
          id="pine"
          d="M0-100l6 23-3-1 7 15-4-1 9 18-7-2 12 20-9-3L26-7 3-13 2 0h-4l-1-13-22 6 13-22-9 2 12-20-6 2 9-19-4 1 7-15-3 1Z"
        />
        <path id="star" d="M0-5Q.5-.5 4 0Q.5.5 0 5Q-.5.5-4 0Q-.5-.5 0-5" fill="#fff3ff" />
      </defs>
      <path fill="url(#sky)" d="M0 0H900V238H0Z" />
      <ellipse cx="631" cy="128" rx="216" ry="134" fill="url(#haze)" />
      {Array.from({ length: 76 }, (_, i) => (
        <circle
          key={i}
          cx={100 + ((i * 677) % 800)}
          cy={8 + ((i * i * 41) % 103)}
          r={i % 5 === 0 ? 1.35 : 0.8}
          fill="#fff"
          opacity={0.35 + 0.14 * (i % 5)}
        />
      ))}
      <circle cx="640" cy="94" r="52" fill="#fff1df" />
      <path
        d="M553 95h61l19 2h30l20 2h-85zm103-18h48l28 3h-58zm-197 6h87l13 3h-46l-35 2zM598 122h108l-14 3h-35l-23 2z"
        fill="#f3b9df"
        opacity=".8"
      />
      <path d="M411 60l119-45-107 44-12 1M690 41l63-28-58 28" fill="#ddd5ff" />
      <use href="#star" x="540" y="46" />
      <use href="#star" x="716" y="51" />
      <use href="#star" x="368" y="37" />
      <path fill="#9a70ca" d="M290 171l182-73 52 41 41-29 34 31 33-14 17 10 54-22 46 20 85-46v89H290" />
      <path
        fill="#7260bd"
        d="M0 60l312 27 38 22 92-44 66 66 20-8 43 23 43 15 34-18 25-2 72-57 89 40 66-74v134H0Z"
      />
      <path
        fill="#c498ed"
        d="M441 65l66 66 20-8 45 24-44-11 13 10-48-15-28-26 4 10-27-33-19 10zM745 84l-29 53-3-16-50 33 11-13z"
      />
      <path
        fill="#50459a"
        d="M0 83l263-23 60 43 37 10 29-8 33 33 61 4 36 14 48 10 55 6 54-13 26-21 25-10 34-38 55 21 84-68v140H0Z"
      />
      <path fill="#342e77" d="M0 114l284-32 146 66 111 19 41 10 101-10 92-54 125-42v123H0Z" />
      <path fill="url(#lake)" d="M465 174h435v64H434Z" />
      {Array.from({ length: 28 }, (_, i) => (
        <path
          key={i}
          fill={i % 3 ? "#ffc9df" : "#efd2ff"}
          opacity={0.76 - i * 0.017}
          d={
            "M" +
            (641 + Math.sin(i * 68) * i * 2.7) +
            " " +
            (175 + i * 2.2) +
            "h" +
            ((i % 5) * 11 + 4) +
            "l-4 1.5h-" +
            ((i % 5) * 11 + 4) +
            "z"
          }
        />
      ))}
      <path
        fill="#393381"
        d="M0 109l412 35 135 33-84 5 100 8-146 12L0 222zM744 162l-69 15 58 2-36 8 203 4v-41z"
      />
      {trees(355, 30, 6, 150, 0.36, "#393381", 0.95)}
      {trees(687, 38, 6, 176, 0.44, "#393381", -1.09)}
      <path d="M0 194l310-66 132 51 84 19 33 9-176 15L0 238z" fill="#242353" />
      {trees(231, 31, 9, 147, 0.82, "#242353", 1.8)}
      {trees(755, 17, 10, 188, 0.87, "#242353", -2)}
      <path fill="#191936" d="M900 142l-44 42-38 9-21 9-78 3-48 18 18 5-64 10H900z" />
      {trees(838, 5, 18, 216, 1.96, "#191936", -3)}
      <g transform="translate(766 144)">
        <path
          d="M17 56C60 69 70 40 51 37c-8-1-10 8-2 8 6-1 3 12-21 3"
          fill="none"
          stroke="#181736"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M-21 66Q-20 36-10 26Q-33 16-26-12L-11-3Q0-6 9-3L25-14Q31 14 15 24Q30 34 31 66"
          fill="#181736"
          stroke="#f3afd5"
          strokeWidth="1.5"
        />
        <path d="M-29 12C-32-26 27-29 28 11" fill="none" stroke="#2b2350" strokeWidth="7" />
        <path d="M-29 12C-32-26 27-29 28 11" fill="none" stroke="#b09bff" strokeWidth="3.6" />
        <rect x="-33" y="4" width="10" height="19" rx="5" fill="#a88dfb" />
        <rect
          x="17"
          y="3"
          width="14"
          height="21"
          rx="6"
          fill="#6250b5"
          stroke="#c1b6ff"
          strokeWidth="2"
        />
        <path
          d="M-19 22Q-6 30 17 21L19 28Q-4 37-19 29L-29 40-50 37-68 44Q-61 31-49 32L-34 34Z"
          fill="#ee859b"
        />
        <path d="M-68 44Q-48 38-41 44L-21 30-29 40-50 37Z" fill="#c4588c" />
      </g>
      <path fill="#191936" d="M703 218l40-13 64 1v18Z" />
      <path fill="url(#shade)" d="M0 0H900V238H0Z" />
    </svg>
  );
});

const colors = ["#9482ed", "#ef9c65", "#6fc9cb", "#e885ab", "#79a6f1", "#90c285"];
export function Avatar({
  n,
  size = 36,
  online,
  talking = false,
}: {
  n: number;
  size?: number;
  online?: boolean;
  talking?: boolean;
}) {
  const dark = ["#282052", "#693722", "#144158", "#592845", "#26385f", "#2b4939"][n];
  const bg = colors[n];
  return (
    <span
      className={"avatar" + (talking ? " talking" : "")}
      style={{ width: size, height: size, background: bg }}
    >
      <svg viewBox="0 0 64 64" aria-hidden>
        <circle cx="16" cy="9" r="15" fill="white" opacity=".13" />
        <path d="M0 47L64 32V64H0Z" fill={dark} opacity=".13" />
        {n % 3 === 0 ? (
          <path d="M12 37L13 12 27 21 38 21 52 12 53 38" fill={dark} />
        ) : n % 3 === 1 ? (
          <path d="M16 33Q-1-3 25 21L39 21Q65-3 48 33" fill={dark} />
        ) : (
          <>
            <circle cx="18" cy="22" r="10" fill={dark} />
            <circle cx="46" cy="22" r="10" fill={dark} />
          </>
        )}
        <rect x="11" y="20" width="42" height="34" rx="15" fill={dark} />
        <ellipse cx="32" cy="51" rx="14" ry="4" fill={dark} />
        <path d="M12 39C5 2 59 2 52 39" stroke={dark} strokeWidth="5" fill="none" />
        <path d="M12 39C5 2 59 2 52 39" stroke="#fff" opacity=".7" strokeWidth="2" fill="none" />
        <rect x="6" y="31" width="8" height="15" rx="4" fill="#eee7ff" />
        <rect x="50" y="31" width="8" height="15" rx="4" fill="#eee7ff" />
        <path d="M23 33v4m18-4v4" stroke="white" strokeWidth="4" strokeLinecap="round" />
        <path
          d="M27 41q2 4 5 0q3 4 5 0"
          fill="none"
          stroke="white"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path d="M17 40h5m20 0h5" stroke="#fa99b7" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {online !== undefined && <i className={online ? "online" : ""} />}
    </span>
  );
}
