//! Report test-only spans and executable Rust independently of LLVM mappings.
//! A mixed cfg such as any(test, target_arch = "wasm32") stays in production.

use std::{env, fs, path::Path};

use proc_macro2::Span;
use syn::{
    Attribute, ImplItemFn, ItemFn, ItemImpl, ItemMod, ItemTrait, TraitItemFn, spanned::Spanned,
    visit::Visit,
};

fn test_only(attrs: &[Attribute]) -> bool {
    attrs.iter().any(|attr| {
        let path = attr.path();
        path.is_ident("test")
            || (path.is_ident("cfg")
                && attr.parse_args::<syn::Ident>().is_ok_and(|id| id == "test"))
            || (path.segments.len() == 2
                && path.segments[0].ident == "tokio"
                && path.segments[1].ident == "test")
    })
}

struct Scopes<'a> {
    path: &'a Path,
    spans: Vec<(usize, usize)>,
    functions: Vec<(usize, usize)>,
}

impl Scopes<'_> {
    fn record(&mut self, span: Span) {
        self.spans.push((span.start().line, span.end().line));
    }

    fn function(&mut self, span: Span) {
        self.functions.push((span.start().line, span.end().line));
    }

    fn external_module(&self, item: &ItemMod) {
        // Only classify conventional sibling files. Custom paths need review.
        if item.attrs.iter().any(|a| a.path().is_ident("path")) {
            return;
        }
        let parent = self.path.parent().unwrap();
        let base = match self.path.file_stem().and_then(|part| part.to_str()) {
            Some("lib" | "main" | "mod") => parent.to_owned(),
            _ => self.path.with_extension(""),
        };
        let module = base.join(item.ident.to_string());
        for candidate in [module.with_extension("rs"), module.join("mod.rs")] {
            if candidate.is_file() {
                let text = fs::read_to_string(&candidate).unwrap();
                println!("{}\t1\t{}\ttest", candidate.display(), text.lines().count());
            }
        }
    }
}

impl<'ast> Visit<'ast> for Scopes<'_> {
    fn visit_item_mod(&mut self, item: &'ast ItemMod) {
        if test_only(&item.attrs) {
            self.record(item.span());
            if item.content.is_none() {
                self.external_module(item);
            }
        } else {
            syn::visit::visit_item_mod(self, item);
        }
    }

    fn visit_item_impl(&mut self, item: &'ast ItemImpl) {
        if test_only(&item.attrs) {
            self.record(item.span());
        } else {
            syn::visit::visit_item_impl(self, item);
        }
    }

    fn visit_item_fn(&mut self, item: &'ast ItemFn) {
        if test_only(&item.attrs) {
            self.record(item.span());
        } else {
            self.function(item.span());
            syn::visit::visit_item_fn(self, item);
        }
    }

    fn visit_impl_item_fn(&mut self, item: &'ast ImplItemFn) {
        if test_only(&item.attrs) {
            self.record(item.span());
        } else {
            self.function(item.span());
            syn::visit::visit_impl_item_fn(self, item);
        }
    }

    fn visit_item_trait(&mut self, item: &'ast ItemTrait) {
        if test_only(&item.attrs) {
            self.record(item.span());
        } else {
            syn::visit::visit_item_trait(self, item);
        }
    }

    fn visit_trait_item_fn(&mut self, item: &'ast TraitItemFn) {
        if test_only(&item.attrs) {
            self.record(item.span());
        } else if item.default.is_some() {
            self.function(item.span());
            syn::visit::visit_trait_item_fn(self, item);
        }
    }
}

fn main() {
    for argument in env::args_os().skip(1) {
        let path = Path::new(&argument);
        let source = fs::read_to_string(path).unwrap();
        let file = syn::parse_file(&source).unwrap_or_else(|e| panic!("{} {e}", path.display()));
        let mut scopes = Scopes {
            path,
            spans: Vec::new(),
            functions: Vec::new(),
        };
        println!("{}\t1\t{}\tsource", path.display(), source.lines().count());
        if test_only(&file.attrs) {
            scopes.spans.push((1, source.lines().count()));
        } else {
            scopes.visit_file(&file);
        }
        for (start, end) in scopes.spans {
            println!("{}\t{start}\t{end}\ttest", path.display());
        }
        for (start, end) in scopes.functions {
            println!("{}\t{start}\t{end}\tfunction", path.display());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_shared_code_and_handles_inline_test_modules_and_methods() {
        let source = r#"#[cfg(any(test, target_arch = "wasm32"))] fn shared() {}
#[cfg(test)]
mod checks {
  fn fixture() {}
}
impl Project {
  #[cfg(test)] fn fake() {}
  fn real() {}
}
#[tokio::test]
async fn relay() {}
trait Rule {
    fn declaration();
    fn defaulted() { fn nested() {} }
    #[cfg(test)] fn fixture() {}
}
#[cfg(test)] trait Fixture { fn fake() {} }"#;
        let mut scopes = Scopes {
            path: Path::new("lib.rs"),
            spans: Vec::new(),
            functions: Vec::new(),
        };
        scopes.visit_file(&syn::parse_file(source).unwrap());
        assert_eq!(scopes.spans, [(2, 5), (7, 7), (10, 11), (15, 15), (17, 17)]);
        assert_eq!(scopes.functions, [(1, 1), (8, 8), (14, 14), (14, 14)]);
    }
}
