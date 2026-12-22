//! In its own process, because the setting is for the whole process.
#![cfg(all(target_os = "linux", target_env = "gnu"))]

use std::sync::{Arc, Barrier};

/// How many separate heaps glibc has made.
fn heaps() -> usize {
    let file = tempfile::NamedTempFile::new().unwrap();
    let path = std::ffi::CString::new(file.path().to_str().unwrap()).unwrap();
    // SAFETY: a valid path and mode; the stream is closed before the file is read.
    unsafe {
        let stream = libc::fopen(path.as_ptr(), c"w".as_ptr());
        assert!(!stream.is_null());
        assert_eq!(libc::malloc_info(0, stream), 0);
        libc::fclose(stream);
    }
    std::fs::read_to_string(file.path()).unwrap().matches("<heap nr=").count()
}

#[test]
fn many_threads_share_two_heaps() {
    tony_the_cat_desktop::heap::keep_small();
    let all_running = Arc::new(Barrier::new(16));
    let threads: Vec<_> = (0..16)
        .map(|_| {
            let all_running = Arc::clone(&all_running);
            std::thread::spawn(move || {
                let data = vec![1u8; 64 * 1024];
                all_running.wait();
                data.len()
            })
        })
        .collect();
    for t in threads {
        assert_eq!(t.join().unwrap(), 64 * 1024);
    }
    assert!(heaps() <= 2, "{} heaps", heaps());
}
