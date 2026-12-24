import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: "#0B0B0B",
          dark: "#2C2C2C",
          light: "#2C2C2C",
          accent: "#D4AF37",
          "accent-dark": "#B89228",
          "accent-soft": "#F8F1D8",
        },
        gold: {
          DEFAULT: "#D4AF37",
          dark: "#B89228",
          soft: "#F8F1D8",
        },
        cream: "#F5F5F5",
        surface: "#FFFFFF",
        ink: {
          DEFAULT: "#0B0B0B",
          charcoal: "#2C2C2C",
          muted: "#777777",
        },
        line: "#E5E5E5",
      },
      fontFamily: {
        sans: ["var(--font-plus-jakarta)", "var(--font-inter)", "Inter", "system-ui", "sans-serif"],
      },
      boxShadow: {
        soft: "0 2px 12px -2px rgba(11, 11, 11, 0.06), 0 1px 3px rgba(11, 11, 11, 0.04)",
        card: "0 10px 30px -10px rgba(11, 11, 11, 0.12), 0 2px 6px rgba(11, 11, 11, 0.05)",
      },
    },
  },
  plugins: [],
};

export default config;
