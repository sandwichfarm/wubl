use std::io;

fn main() -> io::Result<()> {
    wubl_verification::serve(io::stdin().lock(), io::BufWriter::new(io::stdout().lock()))
}
