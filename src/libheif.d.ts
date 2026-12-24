declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  interface HeifImage { get_width(): number; get_height(): number; display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (shown: unknown) => void): void; free(): void }
  interface LibHeif { HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] } }
  const load: () => LibHeif | Promise<LibHeif>;
  export default load;
}
