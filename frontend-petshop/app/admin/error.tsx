'use client';

import { useEffect } from 'react';
import { ErrorNotice } from '../../components/ui/ErrorNotice';

// An admin page that fails to load; the menu stays.
export default function AdminError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return <ErrorNotice digest={error.digest} retry={retry} homeHref="/admin" />;
}
