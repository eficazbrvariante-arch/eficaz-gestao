import { createLucideIcon } from "lucide-react";

/** Motoboy com caixa de entrega: desenho próprio, no traço dos ícones do lucide. */
export const MotoboyIcon = createLucideIcon(
  "motoboy",
  (
    [
      ["circle", { cx: "5", cy: "19.5", r: "2.5" }],
      ["circle", { cx: "19.5", cy: "19.5", r: "2.5" }],
      ["rect", { x: "1", y: "7", width: "7", height: "6.5", rx: "1" }],
      // Capacete com viseira.
      ["path", { d: "M10.5 4.8a2.6 2.6 0 1 1 5.1-.6h-2.2" }],
      ["path", { d: "M10.5 4.8 14.8 6" }],
      // Corpo, perna e base da moto; braço; guidão e garfo.
      ["path", { d: "m12 8.5-1.2 5h4l-1.3 6h-6" }],
      ["path", { d: "m12 8.5 1.8 2.7h3" }],
      ["path", { d: "M16 9h1.2l2.3 8" }],
    ] as const
  ).map(([tag, attrs], index) => [tag, { ...attrs, strokeWidth: "1.75", key: String(index) }])
);
