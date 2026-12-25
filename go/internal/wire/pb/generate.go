// Package pb is lib/wire/wire.proto compiled for Go. Messages have no proto
// package, so their Any type URLs are type.googleapis.com/<Name>, as in Node.
//
// Regenerate after changing wire.proto (protoc and protoc-gen-go on PATH):
//
//	go generate ./internal/wire/pb
package pb

//go:generate protoc --proto_path=../../../../lib/wire --go_out=. --go_opt=paths=source_relative --go_opt=Mwire.proto=github.com/DaniilSmirnov/rehub/go/internal/wire/pb wire.proto
//go:generate protoc --proto_path=../../../../lib/wire --go_out=. --go_opt=paths=source_relative --go_opt=Mprovider-control.proto=github.com/DaniilSmirnov/rehub/go/internal/wire/pb provider-control.proto
