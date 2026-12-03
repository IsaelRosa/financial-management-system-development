// Configuração em JavaScript puro (.mjs): na Hostinger o Next.js usa o compilador WASM
// (glibc antiga no servidor), que não consegue carregar next.config.ts.
// Não converta este arquivo para TypeScript.

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pacotes com binários nativos / worker threads usados na leitura de extratos (PDF + OCR)
  // são carregados via require nativo do Node, fora do bundle.
  serverExternalPackages: ["unpdf", "tesseract.js", "@napi-rs/canvas"],
};

export default nextConfig;
