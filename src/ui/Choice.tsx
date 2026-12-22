interface Option<T extends string> {
  value: T
  title: string
  hint?: string
}

interface Props<T extends string> {
  legend: string
  name: string
  options: Option<T>[]
  value: T
  onChange: (v: T) => void
}

export function Choice<T extends string>({ legend, name, options, value, onChange }: Props<T>) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span><strong>{o.title}</strong>{o.hint && <small>{o.hint}</small>}</span>
        </label>
      ))}
    </fieldset>
  )
}
