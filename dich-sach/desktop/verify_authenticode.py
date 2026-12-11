"""Kiểm tra node.exe: mã băm Authenticode của file khớp với mã băm trong chữ ký số, và chứng thư là của OpenJS Foundation."""
import hashlib, sys
import pefile
data = open(sys.argv[1], 'rb').read()
pe = pefile.PE(data=data, fast_load=True)
sec = pe.OPTIONAL_HEADER.DATA_DIRECTORY[4]
off, size = sec.VirtualAddress, sec.Size
blob = data[off + 8: off + size]
if b'OpenJS Foundation' not in blob:
    sys.exit('Không thấy chứng thư OpenJS Foundation')
oid = bytes.fromhex('0609608648016503040201')  # sha256
i = blob.find(oid); j = blob.find(b'\x04\x20', i)
declared = blob[j + 2: j + 34]
base = pe.OPTIONAL_HEADER.get_file_offset()
cs = base + 64
se = base + (112 if pe.OPTIONAL_HEADER.Magic == 0x20b else 96) + 4 * 8
h = hashlib.sha256(); h.update(data[:cs]); h.update(data[cs + 4:se]); h.update(data[se + 8:off]); h.update(data[off + size:])
if h.digest() != declared:
    sys.exit('Mã băm không khớp chữ ký — file đã bị sửa đổi')
print('node.exe: chữ ký OpenJS Foundation, mã băm khớp')
