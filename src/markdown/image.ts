// Rewrites local image paths (e.g. ![schema](./schema.png)) to a webview-
// safe URI so they can actually load under the panel's CSP — http(s)/data:
// URLs are left untouched. The actual resolution (relative-to-doc-dir +
// webview.asWebviewUri) is injected per render via env.f4dataResolveImageSrc
// since this module has no access to vscode's Uri/Webview APIs.
export function applyImagePathRewrite(md: any): void {
  const defaultImage =
    md.renderer.rules.image ||
    function (tokens: any[], idx: number, options: any, _env: any, self: any) {
      return self.renderToken(tokens, idx, options);
    };

  md.renderer.rules.image = (
    tokens: any[],
    idx: number,
    options: any,
    env: any,
    self: any,
  ) => {
    const token = tokens[idx];
    const srcIndex = token.attrIndex("src");
    if (srcIndex >= 0 && typeof env?.f4dataResolveImageSrc === "function") {
      const resolved = env.f4dataResolveImageSrc(token.attrs[srcIndex][1]);
      if (resolved) {
        token.attrs[srcIndex][1] = resolved;
      }
    }
    return defaultImage(tokens, idx, options, env, self);
  };
}
