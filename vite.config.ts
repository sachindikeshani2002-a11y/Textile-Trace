import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {publicPassportPlugin} from './scripts/public-passports.mjs';
import {seed} from './src/data';
import {publicCatalog} from './src/services/publicPassports';
export default defineConfig({plugins:[publicPassportPlugin({root:process.cwd(),initialCatalog:publicCatalog(seed),sanitize:publicCatalog}),react(),tailwindcss()],build:{rollupOptions:{output:{manualChunks:{charts:['recharts'],validation:['zod','react-hook-form'],framework:['react','react-dom','react-router-dom']}}}}});
