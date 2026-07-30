import type { Config } from "tailwindcss";

/**
 * Podium design tokens.
 *
 * The palette is deliberately narrow: a near-black substrate, one high-voltage
 * accent (volt), and a small set of semantic states. Everything else is
 * derived from opacity so surfaces stack predictably.
 */
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#07080B",
          900: "#0B0D12",
          850: "#0F1218",
          800: "#141821",
          700: "#1C212C",
          600: "#272E3C",
          500: "#3A4356",
        },
        volt: {
          50: "#F2FFE6",
          100: "#E1FFC4",
          200: "#C7FF8F",
          300: "#A9FF52",
          400: "#8AFF3C",
          500: "#6EE81F",
          600: "#54C013",
          700: "#3F8F12",
          800: "#316E14",
          900: "#2A5A16",
        },
        surge: {
          400: "#4FC8FF",
          500: "#1FA9F5",
          600: "#0B87CE",
        },
        prize: {
          400: "#FFC24F",
          500: "#F2A413",
        },
        danger: {
          400: "#FF6B6B",
          500: "#F03E3E",
          600: "#C92A2A",
        },
        muted: {
          DEFAULT: "#8B95A8",
          soft: "#5C6679",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.04em" }],
      },
      borderRadius: {
        xl: "0.875rem",
        "2xl": "1.125rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        card: "0 1px 0 0 rgba(255,255,255,0.04) inset, 0 12px 32px -12px rgba(0,0,0,0.8)",
        lift: "0 24px 60px -24px rgba(0,0,0,0.9)",
        volt: "0 0 0 1px rgba(138,255,60,0.35), 0 12px 40px -16px rgba(138,255,60,0.5)",
      },
      backgroundImage: {
        "grid-fade":
          "linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px)",
        "volt-sheen":
          "linear-gradient(135deg, rgba(138,255,60,0.16) 0%, rgba(31,169,245,0.10) 45%, transparent 70%)",
      },
      backgroundSize: { grid: "44px 44px" },
      keyframes: {
        "fade-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
        pulseRing: {
          "0%": { boxShadow: "0 0 0 0 rgba(138,255,60,0.45)" },
          "70%": { boxShadow: "0 0 0 10px rgba(138,255,60,0)" },
          "100%": { boxShadow: "0 0 0 0 rgba(138,255,60,0)" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.4s cubic-bezier(0.16,1,0.3,1) both",
        shimmer: "shimmer 1.8s infinite",
        "pulse-ring": "pulseRing 2s infinite",
      },
    },
  },
  plugins: [],
};

export default config;
