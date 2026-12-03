const path = require("path");

/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require("nativewind/preset"), require("@sehatkosh/tailwind-config")],
  content: [
    path.join(__dirname, "app/**/*.{ts,tsx}"),
    path.join(__dirname, "components/**/*.{ts,tsx}"),
    path.join(__dirname, "../../packages/mock-data/src/**/*.{ts,tsx}"),
    path.join(__dirname, "../../packages/types/src/**/*.{ts,tsx}"),
  ],
};
