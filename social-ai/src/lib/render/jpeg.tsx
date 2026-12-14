import "server-only";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { SlideImage, fonts, W, H, type SlideSpec } from "./slide";

/** Instagram 用：sRGB の JPEG（API は JPEG のみ・8MB 以下・幅 320〜1440） */
export async function slideJpeg(spec: SlideSpec) {
  const png = Buffer.from(await new ImageResponse(<SlideImage spec={spec} />, { width: W, height: H, fonts: fonts() }).arrayBuffer());
  return sharp(png).flatten({ background: "#ffffff" }).toColorspace("srgb").jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
}
