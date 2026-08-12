'use client';
import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
export default function TaskRedirect() {
  const router = useRouter();
  const { id } = useParams();
  useEffect(() => { router.replace(`/big-events/${id}`); }, [router, id]);
  return null;
}
