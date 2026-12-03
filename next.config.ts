import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pacotes com binários nativos / worker threads usados na leitura de extratos (PDF + OCR)
  // são carregados via require nativo do Node, fora do bundle.
  serverExternalPackages: ["unpdf", "tesseract.js", "@napi-rs/canvas"],
};

export default nextConfig;
