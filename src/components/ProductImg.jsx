import { useState } from 'react'

// תמונת המוצר הראשית מהאתר (products.image_url). אין תמונה / שגיאת טעינה: אייקון ניטרלי
export default function ProductImg({ src, small = false }) {
  const [failed, setFailed] = useState(null)
  const size = small ? 40 : 52
  return (
    <div className={`cmp-thumb${small ? ' thumb-sm' : ''}`}>
      {/^https:\/\//i.test(src || '') && failed !== src
        ? <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
        : <span className="thumb-empty">📦</span>}
    </div>
  )
}
