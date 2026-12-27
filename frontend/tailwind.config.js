/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "var(--ink)",
        muted: "var(--muted)",
        brand: "var(--brand)",
        line: "var(--line)",
        surface: "var(--surface)",
        tint: "var(--tint)",
      },
    },
  },
  plugins: [],
};
