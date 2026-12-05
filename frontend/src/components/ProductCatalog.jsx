import { useEffect, useRef } from 'react'
import { formatDate, formatINR, gapLabel, safeHttpUrl } from '../format.js'
import { Badge, Card, EmptyState, ExternalLink } from './ui.jsx'

const SEVERE_GAPS = new Set(['product_jsonld', 'price'])

// A value can be visible on the page yet absent from its product schema.
function Value({ value, outsideSchema, note }) {
  if (value === null) return <span className="text-slate-400">Not available</span>
  return (
    <>
      {value}
      {outsideSchema && (
        <span className="mt-0.5 block text-xs text-slate-500">
          {note ?? 'Not in product schema'}
        </span>
      )}
    </>
  )
}

const sentence = (text) => text && text.charAt(0).toUpperCase() + text.slice(1)

export default function ProductCatalog({ products, selection }) {
  const rows = useRef(new Map())

  useEffect(() => {
    const row = rows.current.get(selection.id)
    if (!row) return
    row.focus({ preventScroll: true })
    row.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [selection])

  const withGaps = products.filter((item) => item.structured_gaps.length > 0).length

  return (
    <Card
      title="Official Product Catalog & Schema Audit"
      description="Product facts found online, and the structured data AI search engines may be missing."
      aside={
        products.length > 0 && (
          <Badge tone={withGaps ? 'amber' : 'emerald'}>
            {withGaps
              ? `${withGaps} of ${products.length} products have gaps`
              : 'No schema gaps detected'}
          </Badge>
        )
      }
    >
      {products.length === 0 ? (
        <EmptyState title="No products were audited">
          This does not mean the brand has no products or schema. See the coverage notes for this
          report.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th scope="col" className="px-6 py-3">Product</th>
                <th scope="col" className="px-3 py-3">Price</th>
                <th scope="col" className="px-3 py-3">Material / Build</th>
                <th scope="col" className="px-3 py-3">Key specifications</th>
                <th scope="col" className="px-3 py-3">Schema audit</th>
                <th scope="col" className="px-6 py-3 text-right">Store link</th>
              </tr>
            </thead>
            <tbody>
              {products.map((item) => {
                const url = safeHttpUrl(item.source_url)
                const gaps = new Set(item.structured_gaps)
                const official = item.source_type === 'official'
                const selected = selection.id === item.id
                return (
                  <tr
                    key={item.id}
                    tabIndex={-1}
                    aria-current={selected || undefined}
                    ref={(node) => {
                      if (node) rows.current.set(item.id, node)
                      else rows.current.delete(item.id)
                    }}
                    className={`border-t border-slate-100 align-top outline-offset-[-2px] ${
                      selected ? 'bg-indigo-50 outline-2 outline-indigo-500' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="max-w-80 px-6 py-4">
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                        >
                          {item.product_name}
                        </a>
                      ) : (
                        <span className="font-semibold">{item.product_name}</span>
                      )}
                      <p className="mt-1 text-xs text-slate-500">
                        {official ? 'Official store' : 'Marketplace'} · Checked{' '}
                        {formatDate(item.freshness_date)} · Evidence from {item.evidence_method ?? 'page'}
                      </p>
                    </td>
                    <td className="px-3 py-4 font-semibold whitespace-nowrap tabular-nums">
                      <Value
                        value={formatINR(item.price)}
                        outsideSchema={gaps.has('price')}
                        note={
                          item.schema_audit_labels?.price?.includes('Present in text')
                            ? 'Present in text, missing from JSON-LD schema'
                            : undefined
                        }
                      />
                    </td>
                    <td className="px-3 py-4">
                      <Value
                        value={sentence(item.material)}
                        outsideSchema={gaps.has('material')}
                        note={
                          item.schema_audit_labels?.material?.includes('Present in text')
                            ? 'Present in text, missing from JSON-LD schema'
                            : undefined
                        }
                      />
                    </td>
                    <td className="px-3 py-4">
                      {(() => {
                        const dynamicSpecs = Object.entries(item.extracted_specs ?? {}).filter(
                          ([key, val]) => val && !['material', 'cushioning_spec'].includes(key),
                        )
                        if (dynamicSpecs.length > 0) {
                          return (
                            <ul className="space-y-1 text-xs text-slate-700">
                              {dynamicSpecs.slice(0, 4).map(([key, val]) => (
                                <li key={key}>
                                  <span className="font-medium text-slate-500">
                                    {key.replace(/_/g, ' ')}:
                                  </span>{' '}
                                  {val}
                                </li>
                              ))}
                            </ul>
                          )
                        }
                        return (
                          <Value
                            value={sentence(item.cushioning_spec)}
                            outsideSchema={gaps.has('cushioning_spec')}
                            note={
                              item.schema_audit_labels?.cushioning_spec?.includes('Present in text')
                                ? 'Present in text, missing from JSON-LD schema'
                                : undefined
                            }
                          />
                        )
                      })()}
                    </td>
                    <td className="px-3 py-4">
                      {item.structured_gaps.length > 0 ? (
                        <ul className="flex max-w-64 flex-wrap gap-1.5">
                          {item.structured_gaps.map((gap) => (
                            <li key={gap}>
                              <Badge tone={SEVERE_GAPS.has(gap) ? 'rose' : 'amber'}>
                                {item.schema_audit_labels?.[gap] ?? gapLabel(gap)}
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      ) : official ? (
                        <Badge tone="emerald">No gaps detected</Badge>
                      ) : (
                        <span className="text-slate-400">Not audited</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      {url ? (
                        <ExternalLink
                          href={url}
                          label={`Visit ${official ? 'store page' : 'listing'} for ${item.product_name} (opens in a new tab)`}
                        >
                          {official ? 'Visit store page' : 'View listing'}
                        </ExternalLink>
                      ) : (
                        <span className="text-slate-400">Unavailable</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
