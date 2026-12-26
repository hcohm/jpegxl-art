export interface JxlWasmModule {
  jxl_from_tree(code: string): Uint8Array;
  decode(jxlBytes: Uint8Array): Uint8Array;
}

export interface JxlWasmOptions {
  locateFile?: (path: string, scriptDirectory: string) => string;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance) => void
  ) => WebAssembly.Exports | Record<string, never>;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
  onAbort?: (what: unknown) => void;
  onRuntimeInitialized?: () => void;
}

export default function createJxlModule(
  options?: JxlWasmOptions
): Promise<JxlWasmModule>;
