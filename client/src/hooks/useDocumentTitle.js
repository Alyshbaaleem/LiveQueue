import { useEffect } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    if (typeof document !== 'undefined' && title) {
      document.title = title;
    }
  }, [title]);
}
