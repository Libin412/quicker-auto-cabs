import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        autoYellow: {
          400: "#FACC15",
          500: "#EAB308",
          600: "#CA8A04",
        },
        autoGreen: {
          500: "#16A34A",
          600: "#15803D",
        },
      },
      animation: {
        "radar-ping": "radarPing 2s cubic-bezier(0, 0, 0.2, 1) infinite",
      },
      keyframes: {
        radarPing: {
          "0%": { transform: "scale(0.8)", opacity: "0.85" },
          "75%, 100%": { transform: "scale(2.2)", opacity: "0" },
        },
      },
    },
  },
  plugins: [],
};

export default config;
