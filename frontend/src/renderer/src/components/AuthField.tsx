import * as Form from '@radix-ui/react-form'
import type { InputHTMLAttributes } from 'react'

export function AuthField({
  label,
  name,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { name: string; label: string }): React.JSX.Element {
  return (
    <Form.Field className="auth-field" name={name}>
      <Form.Label>{label}</Form.Label>
      <Form.Control asChild>
        <input {...input} />
      </Form.Control>
    </Form.Field>
  )
}
