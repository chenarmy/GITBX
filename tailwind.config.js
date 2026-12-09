/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    "./src/**/*.{ts,tsx,vue}",
    "./index.html",
  ],
  theme: {
    extend: {
      fontFamily: {
        // Keep every `font-sans` surface in sync with Settings → Font.
        // Without this mapping Tailwind's utility resets those surfaces to
        // ui-sans-serif, overriding the dynamic family applied by the app.
        sans: ["var(--gitbx-font-family)"],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        dialog: "var(--radius-dialog)",
        card: "var(--radius-card)",
        popover: "var(--radius-popover)",
        lg: "var(--radius-card)",
        md: "var(--radius)",
        control: "var(--radius-control)",
        sm: "calc(var(--radius) - 2px)",
        xs: "var(--radius-xs)",
      },
    },
  },
  plugins: [],
};
