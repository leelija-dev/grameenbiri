"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { cn } from "cn";
import * as React from "react";

import { Label } from "./label";

type FormErrors = Record<string, string | undefined>;

type FormContextValue = { errors: FormErrors };

type FormFieldContextValue = { name: string };

type FormItemContextValue = {
  id: string;
  descriptionId: string;
  messageId: string;
};

const FormContext = React.createContext<FormContextValue>({ errors: {} });

const FormFieldContext = React.createContext<FormFieldContextValue | null>(null);

const FormItemContext = React.createContext<FormItemContextValue | null>(null);

function useFormField() {
  const { errors } = React.useContext(FormContext);
  const field = React.useContext(FormFieldContext);
  const item = React.useContext(FormItemContext);

  if (!field) {
    throw new Error("FormField components must be used inside <FormField>");
  }
  if (!item) {
    throw new Error("FormField components must be used inside <FormItem>");
  }

  return {
    name: field.name,
    error: errors[field.name],
    ...item,
  };
}

type FormProps = React.ComponentProps<"form"> & { errors?: FormErrors };

function Form({ errors, className, children, ...props }: FormProps) {
  const value = React.useContext(FormContext);
  const contextValue = React.useMemo(
    () => ({ errors: errors ?? value.errors }),
    [errors, value.errors],
  );

  return (
    <FormContext.Provider value={contextValue}>
      <form data-slot="form" className={cn("flex flex-col gap-4", className)} {...props}>
        {children}
      </form>
    </FormContext.Provider>
  );
}

type FormFieldProps = React.ComponentProps<"div"> & { name: string };

function FormField({ name, className, children, ...props }: FormFieldProps) {
  const value = React.useMemo(() => ({ name }), [name]);

  return (
    <FormFieldContext.Provider value={value}>
      <div
        data-slot="form-field"
        data-name={name}
        className={cn("grid gap-4", className)}
        {...props}
      >
        {children}
      </div>
    </FormFieldContext.Provider>
  );
}

function FormItem({ className, children, ...props }: React.ComponentProps<"div">) {
  const id = React.useId();

  const value = React.useMemo<FormItemContextValue>(
    () => ({
      id,
      descriptionId: `${id}-form-item-description`,
      messageId: `${id}-form-item-message`,
    }),
    [id],
  );

  return (
    <FormItemContext.Provider value={value}>
      <div data-slot="form-item" className={cn("flex flex-col gap-2", className)} {...props}>
        {children}
      </div>
    </FormItemContext.Provider>
  );
}

function FormLabel({ className, ...props }: React.ComponentProps<"label">) {
  const { id, error } = useFormField();

  return (
    <Label
      data-slot="form-label"
      data-invalid={error ? "" : undefined}
      htmlFor={id}
      className={cn("data-[invalid]:text-destructive", className)}
      {...props}
    />
  );
}

type FormControlProps = Omit<React.ComponentProps<"div">, "children"> & {
  children?: React.ReactNode;
};

function FormControl({ children, ...slotProps }: FormControlProps) {
  const { id, error, descriptionId, messageId } = useFormField();

  const controlProps = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": cn(descriptionId, error ? messageId : "").trim() || undefined,
    ...slotProps,
  };

  return <Slot {...controlProps}>{children}</Slot>;
}

type SlotProps = Omit<React.ComponentProps<"div">, "children"> & {
  children?: React.ReactNode;
};

function Slot({ children, ...slotProps }: SlotProps) {
  if (!React.isValidElement(children)) {
    return null;
  }

  const childProps = children.props as React.ComponentProps<"div">;
  const merged = mergeProps<"div">(slotProps, childProps);

  return React.cloneElement(children, merged);
}

function FormDescription({ className, ...props }: React.ComponentProps<"p">) {
  const { descriptionId } = useFormField();

  return (
    <p
      id={descriptionId}
      data-slot="form-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function FormMessage({ className, children, ...props }: React.ComponentProps<"p">) {
  const { error, messageId } = useFormField();
  const body = children ?? error;

  if (!body) {
    return null;
  }

  return (
    <p
      id={messageId}
      data-slot="form-message"
      role="alert"
      className={cn("text-sm font-medium text-destructive", className)}
      {...props}
    >
      {body}
    </p>
  );
}

export type { FormErrors, FormProps };
export {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useFormField,
};
