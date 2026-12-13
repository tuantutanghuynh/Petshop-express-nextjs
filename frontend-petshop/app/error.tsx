'use client';

import { useEffect } from 'react';
import { ErrorNotice } from '../components/ui/ErrorNotice';

// Any storefront page that fails to load; the header and footer stay (they are in the layout).
export default function StoreError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return <main id="main"><ErrorNotice digest={error.digest} retry={retry} homeHref="/" /></main>;
}
