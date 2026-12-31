/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Minimal, strictly typed local declarations for React 19 and JSX intrinsics used by
 * FL-Agent's frontend prototype. Kept local so strict TypeScript checks pass without
 * adding external @types/react or @types/react-dom dependencies.
 */

declare module 'react' {
  export type Key = string | number | bigint;
  export type ReactNode =
    | ReactElement
    | string
    | number
    | bigint
    | boolean
    | null
    | undefined
    | Iterable<ReactNode>;

  export interface ReactElement<P = object> {
    type: string | ((props: P) => ReactNode);
    props: P;
    key: Key | null;
  }

  export interface RefObject<T> {
    readonly current: T | null;
  }

  export type RefCallback<T> = (instance: T | null) => void;
  export type Ref<T> = RefCallback<T> | RefObject<T> | null | undefined;

  export interface RefAttributes<T> {
    key?: Key | null;
    ref?: Ref<T>;
  }

  export type ComponentType<P = object> = (props: P) => ReactElement | null;

  export interface ForwardRefExoticComponent<P> {
    (props: P): ReactElement | null;
    displayName?: string;
  }

  export interface CSSProperties {
    width?: string | number;
    height?: string | number;
    minHeight?: string | number;
    maxHeight?: string | number;
    color?: string;
    backgroundColor?: string;
    [property: `--${string}`]: string | number | undefined;
  }

  export interface SyntheticEvent<T = Element> {
    currentTarget: EventTarget & T;
    target: EventTarget;
    preventDefault(): void;
    stopPropagation(): void;
  }

  export interface FormEvent<T = Element> extends SyntheticEvent<T> {}

  export interface ChangeEvent<T = Element> extends SyntheticEvent<T> {
    target: EventTarget & T;
  }

  export interface MouseEvent<T = Element> extends SyntheticEvent<T> {}

  export interface HTMLAttributes<T> extends RefAttributes<T> {
    id?: string;
    className?: string;
    title?: string;
    role?: string;
    tabIndex?: number;
    style?: CSSProperties;
    children?: ReactNode;
    onClick?: (event: MouseEvent<T>) => void;
    'aria-label'?: string;
    'aria-hidden'?: boolean;
    'aria-expanded'?: boolean;
    'aria-pressed'?: boolean;
  }

  export interface ButtonHTMLAttributes<T> extends HTMLAttributes<T> {
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
  }

  export interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    type?: string;
    name?: string;
    value?: string | number;
    defaultValue?: string | number;
    checked?: boolean;
    defaultChecked?: boolean;
    placeholder?: string;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    maxLength?: number;
    minLength?: number;
    autoComplete?: string;
    onChange?: (event: ChangeEvent<T>) => void;
  }

  export interface SelectHTMLAttributes<T> extends HTMLAttributes<T> {
    name?: string;
    value?: string | number;
    defaultValue?: string | number;
    required?: boolean;
    disabled?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  }

  export interface OptionHTMLAttributes<T> extends HTMLAttributes<T> {
    value?: string | number;
    disabled?: boolean;
    selected?: boolean;
  }

  export interface LabelHTMLAttributes<T> extends HTMLAttributes<T> {
    htmlFor?: string;
  }

  export interface FormHTMLAttributes<T> extends HTMLAttributes<T> {
    onSubmit?: (event: FormEvent<T>) => void;
    noValidate?: boolean;
  }

  export interface TextareaHTMLAttributes<T> extends HTMLAttributes<T> {
    name?: string;
    value?: string;
    placeholder?: string;
    required?: boolean;
    disabled?: boolean;
    rows?: number;
    onChange?: (event: ChangeEvent<T>) => void;
  }

  export interface SVGProps<T> extends HTMLAttributes<T> {
    xmlns?: string;
    width?: string | number;
    height?: string | number;
    viewBox?: string;
    fill?: string;
    stroke?: string;
    strokeWidth?: string | number;
    strokeLinecap?: 'butt' | 'round' | 'square' | 'inherit';
    strokeLinejoin?: 'miter' | 'round' | 'bevel' | 'inherit';
  }

  export interface SVGCircleProps<T> extends SVGProps<T> {
    cx?: string | number;
    cy?: string | number;
    r?: string | number;
  }

  export type SetStateAction<S> = S | ((prevState: S) => S);
  export type Dispatch<A> = (value: A) => void;

  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useState<S = undefined>(): [
    S | undefined,
    Dispatch<SetStateAction<S | undefined>>,
  ];

  export type DependencyList = readonly unknown[];
  export type EffectCallback = () => void | (() => void);
  export function useEffect(effect: EffectCallback, deps?: DependencyList): void;

  export function StrictMode(props: { children?: ReactNode }): ReactElement | null;
  export function Fragment(props: { children?: ReactNode }): ReactElement | null;

  const React: {
    StrictMode: typeof StrictMode;
    Fragment: typeof Fragment;
    useState: typeof useState;
    useEffect: typeof useEffect;
  };
  export default React;
}

declare module 'react/jsx-runtime' {
  import type {
    ButtonHTMLAttributes,
    FormHTMLAttributes,
    HTMLAttributes,
    InputHTMLAttributes,
    Key,
    LabelHTMLAttributes,
    OptionHTMLAttributes,
    ReactElement,
    ReactNode,
    SelectHTMLAttributes,
    SVGCircleProps,
    SVGProps,
    TextareaHTMLAttributes,
  } from 'react';

  export { Fragment } from 'react';
  export function jsx(
    type: string | ((props: object) => ReactNode),
    props: object,
    key?: Key | null
  ): ReactElement;
  export function jsxs(
    type: string | ((props: object) => ReactNode),
    props: object,
    key?: Key | null
  ): ReactElement;

  export namespace JSX {
    type Element = ReactElement;
    interface ElementChildrenAttribute {
      children: object;
    }
    interface IntrinsicAttributes {
      key?: Key | null;
    }
    interface IntrinsicElements {
      aside: HTMLAttributes<HTMLElement>;
      br: HTMLAttributes<HTMLBRElement>;
      button: ButtonHTMLAttributes<HTMLButtonElement>;
      circle: SVGCircleProps<SVGCircleElement>;
      div: HTMLAttributes<HTMLDivElement>;
      footer: HTMLAttributes<HTMLElement>;
      form: FormHTMLAttributes<HTMLFormElement>;
      h1: HTMLAttributes<HTMLHeadingElement>;
      h2: HTMLAttributes<HTMLHeadingElement>;
      h3: HTMLAttributes<HTMLHeadingElement>;
      h4: HTMLAttributes<HTMLHeadingElement>;
      header: HTMLAttributes<HTMLElement>;
      input: InputHTMLAttributes<HTMLInputElement>;
      label: LabelHTMLAttributes<HTMLLabelElement>;
      main: HTMLAttributes<HTMLElement>;
      nav: HTMLAttributes<HTMLElement>;
      option: OptionHTMLAttributes<HTMLOptionElement>;
      p: HTMLAttributes<HTMLParagraphElement>;
      section: HTMLAttributes<HTMLElement>;
      select: SelectHTMLAttributes<HTMLSelectElement>;
      span: HTMLAttributes<HTMLSpanElement>;
      strong: HTMLAttributes<HTMLElement>;
      svg: SVGProps<SVGSVGElement>;
      textarea: TextareaHTMLAttributes<HTMLTextAreaElement>;
    }
  }
}

declare module 'react-dom/client' {
  import type { ReactNode } from 'react';

  export interface Root {
    render(children: ReactNode): void;
    unmount(): void;
  }

  export function createRoot(container: Element | DocumentFragment): Root;
}
