import { useEffect, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Backend } from '../../shared/contracts/backend';
import type { PageSize } from './layout';

GlobalWorkerOptions.workerSrc = workerUrl;
export interface Artifact {
  projectId: string;
  buildId: string;
}

export function usePdfDocument(api: Backend, artifact: Artifact) {
  const [loaded, setDocument] = useState<{
    pdf: PDFDocumentProxy;
    sizes: PageSize[];
    buildId: string;
  }>();
  const [error, setError] = useState('');
  useEffect(() => {
    let obsolete = false;
    let task: ReturnType<typeof getDocument> | undefined;
    setError('');
    async function load() {
      const bytes = await api.readArtifact(artifact.projectId, artifact.buildId);
      if (obsolete) return;
      const base = new URL('./pdf/', document.baseURI).href;
      task = getDocument({
        data: new Uint8Array(bytes),
        cMapUrl: `${base}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${base}standard_fonts/`,
        wasmUrl: `${base}wasm/`,
      });
      const pdf = await task.promise;
      const sizes: PageSize[] = [];
      // Collect exact page dimensions with at most eight pending worker requests.
      for (let first = 1; first <= pdf.numPages; first += 8) {
        if (obsolete) return;
        const batch = Array.from(
          { length: Math.min(8, pdf.numPages - first + 1) },
          async (_, offset) => {
            const page = await pdf.getPage(first + offset);
            const { width, height } = page.getViewport({ scale: 1 });
            return { width, height };
          },
        );
        sizes.push(...(await Promise.all(batch)));
      }
      if (!obsolete) setDocument({ pdf, sizes, buildId: artifact.buildId });
    }
    void load().catch((reason) => {
      if (!obsolete) setError(String(reason));
    });
    return () => {
      obsolete = true;
      void task?.destroy();
    };
  }, [api, artifact.projectId, artifact.buildId]);
  return { loaded, error };
}
