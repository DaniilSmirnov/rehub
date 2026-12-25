package vnc

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
)

// Framebuffer is the device screen as RGBA, ready for the JPEG encoder.
type Framebuffer struct {
	Width, Height int
	img           *image.RGBA
}

const maxPixels = 16777216

func NewFramebuffer(width, height int) (*Framebuffer, error) {
	if width < 1 || height < 1 || width*height > maxPixels {
		return nil, errors.New("Unsupported VNC framebuffer size")
	}
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for i := 3; i < len(img.Pix); i += 4 {
		img.Pix[i] = 255
	}
	return &Framebuffer{Width: width, Height: height, img: img}, nil
}

func (f *Framebuffer) check(x, y, width, height int) error {
	if x < 0 || y < 0 || width < 0 || height < 0 || x+width > f.Width || y+height > f.Height {
		return errors.New("VNC rectangle outside framebuffer")
	}
	return nil
}

// Apply draws a Raw or CopyRect rectangle.
func (f *Framebuffer) Apply(rect Rect) error {
	if err := f.check(rect.X, rect.Y, rect.Width, rect.Height); err != nil {
		return err
	}
	stride := f.img.Stride
	rowBytes := rect.Width * 4
	switch rect.Encoding {
	case encodingCopyRect:
		if err := f.check(rect.SrcX, rect.SrcY, rect.Width, rect.Height); err != nil {
			return err
		}
		// Snapshot first: source and destination may overlap
		copied := make([]byte, rowBytes*rect.Height)
		for row := 0; row < rect.Height; row++ {
			start := (rect.SrcY+row)*stride + rect.SrcX*4
			copy(copied[row*rowBytes:], f.img.Pix[start:start+rowBytes])
		}
		for row := 0; row < rect.Height; row++ {
			start := (rect.Y+row)*stride + rect.X*4
			copy(f.img.Pix[start:start+rowBytes], copied[row*rowBytes:(row+1)*rowBytes])
		}
		return nil
	case encodingRaw:
		if len(rect.Data) != rowBytes*rect.Height {
			return errors.New("Unsupported VNC rectangle")
		}
		// B G R X from the server, R G B A for the encoder
		for row := 0; row < rect.Height; row++ {
			src := rect.Data[row*rowBytes : (row+1)*rowBytes]
			dst := f.img.Pix[(rect.Y+row)*stride+rect.X*4:]
			for i := 0; i < rowBytes; i += 4 {
				dst[i] = src[i+2]
				dst[i+1] = src[i+1]
				dst[i+2] = src[i]
				dst[i+3] = 255
			}
		}
		return nil
	}
	return errors.New("Unsupported VNC rectangle")
}

// JPEG encodes the framebuffer.
func (f *Framebuffer) JPEG(quality int) ([]byte, error) {
	var out bytes.Buffer
	out.Grow(256 * 1024)
	if err := jpeg.Encode(&out, f.img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
